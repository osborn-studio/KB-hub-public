"""Canonical structured extraction. Originals are never overwritten.

OCR is an injected callable accepting image bytes and original location. This
module has no knowledge of product users, model secrets or product databases.
"""
from __future__ import annotations

from contextlib import contextmanager
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

from .file_formats import FORMATS, IMAGE_FORMATS, LEGACY_TARGETS, TEXT_FORMATS, PARSER_VERSION, office_binary


class SourceError(Exception):
    def __init__(self, code, message, status=422):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


class StaticHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden, self.parts = 0, []
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.hidden += 1
        if tag in ('p', 'div', 'br', 'tr', 'h1', 'h2', 'h3', 'li'):
            self.parts.append('\n')
    def handle_endtag(self, tag):
        if tag in ('script', 'style'):
            self.hidden = max(0, self.hidden - 1)
    def handle_data(self, value):
        if not self.hidden:
            self.parts.append(value)


def decode_text(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode('utf-16')
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            text = data.decode(encoding)
            if '\x00' in text or sum(ord(c) < 32 and c not in '\t\r\n' for c in text) > len(text) * .01:
                break
            return text
        except UnicodeError:
            pass
    raise SourceError('BAD_TEXT_ENCODING', '文本编码无法可靠识别，请导出为 UTF-8 后重试')


def check_zip(path):
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > 20000 or sum(e.file_size for e in entries) > int(os.getenv('KNOWHUB_UNPACK_MAX_BYTES', '268435456')):
            raise SourceError('DOCUMENT_TOO_LARGE', '文件解压规模超过处理预算')


@contextmanager
def converted_office(path, suffix):
    binary = office_binary()
    if not binary:
        raise SourceError('CONVERTER_UNAVAILABLE', '旧版 Office 转换器尚未就绪，请联系管理员配置 LibreOffice', 503)
    if suffix != '.rtf' and path.read_bytes()[:8] != bytes.fromhex('d0cf11e0a1b11ae1'):
        raise SourceError('BAD_FORMAT', '文件不是有效的旧版 Office 二进制文件')
    with tempfile.TemporaryDirectory(prefix='kh-office-') as work:
        root = Path(work)
        original = root / ('input' + suffix)
        original.write_bytes(path.read_bytes())
        profile = root / 'profile'
        user_dir = profile / 'user'
        user_dir.mkdir(parents=True)
        (user_dir / 'registrymodifications.xcu').write_text(
            '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry">'
            '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>'
            '<item oor:path="/org.openoffice.Office.Common/Load"><prop oor:name="UpdateDocMode" oor:op="fuse"><value>0</value></prop></item></oor:items>', encoding='utf8')
        result = subprocess.run([binary, '-env:UserInstallation=' + profile.as_uri(), '--headless', '--nologo',
            '--nodefault', '--nofirststartwizard', '--norestore', '--convert-to', LEGACY_TARGETS[suffix][1:],
            '--outdir', str(root), str(original)], capture_output=True,
            timeout=float(os.getenv('KNOWHUB_CONVERSION_TIMEOUT', '60')),
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        output = root / ('input' + LEGACY_TARGETS[suffix])
        if result.returncode or not output.is_file():
            raise SourceError('CONVERSION_FAILED', '旧格式转换失败，文件可能损坏、加密或依赖外部内容')
        yield output


def extract_sections(path, filename=None, ocr=None):
    path = Path(path)
    suffix = Path(filename or path.name).suffix.lower()
    if suffix not in FORMATS:
        raise SourceError('UNSUPPORTED_FORMAT', '当前文件格式尚未支持')
    sections, warnings = [], []

    def add(text, locator):
        if str(text).strip():
            sections.append({'text': str(text), 'locator': {**locator, 'parser_version': PARSER_VERSION}})

    def scan(data, locator):
        if not ocr:
            warnings.append('OCR_REQUIRED: 部分图片尚未识别：' + json.dumps(locator, ensure_ascii=False))
            return
        try:
            add(ocr(data, locator), {**locator, 'extraction_method': 'ocr'})
        except SourceError as exc:
            if exc.code=='OCR_CANCELLED':
                raise
            warnings.append(exc.code + ': ' + exc.message + ' ' + json.dumps(locator, ensure_ascii=False))

    if suffix in LEGACY_TARGETS:
        try:
            with converted_office(path, suffix) as converted:
                sections, warnings = extract_sections(converted, ocr=ocr)
                for section in sections:
                    section['locator'].update({'converted_from': suffix, 'conversion_engine': 'LibreOffice'})
                return sections, warnings
        except subprocess.TimeoutExpired as exc:
            raise SourceError('CONVERSION_TIMEOUT', '旧格式转换超时，请检查文件后重试', 504) from exc
    if suffix in ('.docx', '.xlsx', '.pptx', '.epub'):
        if not zipfile.is_zipfile(path):
            raise SourceError('BAD_FORMAT', '文件格式损坏或已加密，请重新导出后上传')
        check_zip(path)

    if suffix == '.pdf':
        import fitz
        with fitz.open(path) as document:
            if not document.is_pdf:
                raise SourceError('BAD_FORMAT', '文件内容不是 PDF')
            if document.needs_pass:
                raise SourceError('ENCRYPTED_FILE', '文件已加密，请解密后重新上传')
            if len(document) > int(os.getenv('KNOWHUB_MAX_DOCUMENT_PAGES', '500')):
                raise SourceError('DOCUMENT_TOO_LARGE', 'PDF 页数超过本轮处理预算')
            for page_index, page in enumerate(document):
                text = page.get_text('text')
                add(text, {'type': 'pdf', 'page': page_index + 1})
                images = page.get_images(full=True)
                if not text.strip():
                    scan(page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5)).tobytes('png'), {'type': 'pdf', 'page': page_index + 1})
                else:
                    for image_index, image in enumerate(images):
                        try:
                            value = document.extract_image(image[0])
                            scan(value['image'], {'type': 'pdf', 'page': page_index + 1, 'image': image_index + 1})
                        except (ValueError, RuntimeError):
                            warnings.append(f'IMAGE_UNREADABLE: PDF 第 {page_index + 1} 页图片无法读取')
    elif suffix == '.docx':
        from docx import Document
        document = Document(path)
        headings = []
        import re
        for index, paragraph in enumerate(document.paragraphs):
            match = re.search(r'Heading\s+(\d+)', paragraph.style.name if paragraph.style else '')
            if match:
                headings = headings[:int(match.group(1)) - 1] + [paragraph.text]
            add(paragraph.text, {'type': 'docx', 'paragraph': index + 1, 'heading_path': list(headings)})
        def table_rows(table, table_path):
            for r, row in enumerate(table.rows, 1):
                add(' | '.join(cell.text for cell in row.cells), {'type': 'docx', 'table': table_path, 'row': r})
                for c, cell in enumerate(row.cells, 1):
                    for nested, child in enumerate(cell.tables, 1):
                        table_rows(child, f'{table_path}.{r}.{c}.{nested}')
        for i, table in enumerate(document.tables, 1):
            table_rows(table, i)
        for rel in document.part.rels.values():
            if 'image' in rel.reltype and not rel.is_external:
                scan(rel.target_part.blob, {'type': 'docx', 'image': rel.rId})
        from lxml import etree
        for part in document.part.package.parts:
            name=str(part.partname)
            if any(kind in name for kind in ('/header','/footer','/footnotes','/endnotes')) and name.endswith('.xml'):
                root=etree.fromstring(part.blob)
                for index, paragraph in enumerate(root.xpath('//*[local-name()="p"]'),1):
                    add(''.join(paragraph.xpath('.//*[local-name()="t"]/text()')),
                        {'type':'docx','part':name,'paragraph':index})
                for rel in part.rels.values():
                    if 'image' in rel.reltype and not rel.is_external:
                        scan(rel.target_part.blob,{'type':'docx','part':name,'image':rel.rId})
        for index, paragraph in enumerate(document.element.xpath('.//w:txbxContent//w:p'),1):
            add(''.join(paragraph.xpath('.//w:t/text()')),{'type':'docx','kind':'textbox','paragraph':index})
    elif suffix == '.pptx':
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE
        deck = Presentation(path)
        def shapes(items, slide_number, ancestors=()):
            for number, shape in enumerate(items, 1):
                key = (*ancestors, number)
                locator = {'type': 'pptx', 'slide': slide_number, 'shape': key[0], 'shape_path': list(key)}
                if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                    shapes(shape.shapes, slide_number, key)
                if shape.has_text_frame:
                    add(shape.text, locator)
                if shape.has_table:
                    for r, row in enumerate(shape.table.rows, 1):
                        add(' | '.join(cell.text for cell in row.cells), {**locator, 'row': r})
                if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    scan(shape.image.blob, locator)
                if getattr(shape,'has_chart',False):
                    chart=shape.chart
                    for series in chart.series:
                        add(str(series.name)+': '+str(list(series.values)),{**locator,'kind':'chart_cached_values'})
                    warnings.append('CHART_CACHED_VALUES: 图表数值来自文件缓存，未重新计算')
        for number, slide in enumerate(deck.slides, 1):
            shapes(slide.shapes, number)
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame:
                add(slide.notes_slide.notes_text_frame.text, {'type': 'pptx', 'slide': number, 'kind': 'notes'})
    elif suffix == '.xlsx':
        from openpyxl import load_workbook
        from openpyxl.utils import get_column_letter
        values = load_workbook(path, data_only=True, read_only=True)
        formulas = load_workbook(path, data_only=False, read_only=False, keep_links=False)
        try:
            for sheet in formulas:
                if sheet.max_row*sheet.max_column>int(os.getenv('KNOWHUB_XLSX_MAX_CELLS','5000000')):
                    raise SourceError('SPREADSHEET_TOO_LARGE','工作表范围超过安全预算，可能包含远端格式空白，请清理空白区域或按工作表拆分；原件已保留')
                cached = values[sheet.title]
                # Iterate cached values once. Random reads on ReadOnlyWorksheet
                # rescan the XML for every formula and become quadratic.
                cached_rows=iter(cached.iter_rows(values_only=True))
                cells_seen=0
                for row_number, row in enumerate(sheet.iter_rows(), 1):
                    cached_row=next(cached_rows,())
                    cells_seen+=len(row)
                    if cells_seen>int(os.getenv('KNOWHUB_XLSX_MAX_CELLS','5000000')):
                        raise SourceError('SPREADSHEET_TOO_LARGE','工作表单元格数量超过安全预算，请按工作表拆分；原件已保留')
                    output, occupied = [], []
                    for column, cell in enumerate(row, 1):
                        if cell.value is None:
                            continue
                        coordinate = f'{get_column_letter(column)}{row_number}'
                        occupied.append(coordinate)
                        if cell.data_type == 'f':
                            value = cached_row[column-1] if column<=len(cached_row) else None
                            output.append(f'{coordinate}: {cell.value} [缓存结果: {value if value is not None else "不可用；未重算"}]')
                            if value is None:
                                warnings.append(f'{sheet.title}!{coordinate} 缺少已保存公式结果；未重算')
                        else:
                            output.append(f'{coordinate}: {cell.value}')
                    if output:
                        add(' | '.join(output), {'type': 'xlsx', 'sheet': sheet.title,
                            'range': f'{occupied[0]}:{occupied[-1]}', 'row': row_number})
                for index, image in enumerate(sheet._images, 1):
                    anchor = getattr(image.anchor, '_from', None)
                    locator = {'type': 'xlsx', 'sheet': sheet.title, 'image': index}
                    if anchor is not None:
                        locator['cell'] = f'{get_column_letter(anchor.col + 1)}{anchor.row + 1}'
                    scan(image._data(), locator)
        finally:
            values.close()
            formulas.close()
    elif suffix in IMAGE_FORMATS:
        from PIL import Image
        with Image.open(path) as picture:
            for index in range(min(getattr(picture, 'n_frames', 1), int(os.getenv('KNOWHUB_MAX_IMAGE_FRAMES', '100')))):
                picture.seek(index)
                buffer = io.BytesIO()
                picture.convert('RGB').save(buffer, format='PNG')
                scan(buffer.getvalue(), {'type': 'image', 'frame': index + 1})
    elif suffix in TEXT_FORMATS:
        add(decode_text(path.read_bytes()), {'type': 'text', 'line': 1, 'format': suffix})
    elif suffix in ('.html', '.htm'):
        parser = StaticHTML()
        parser.feed(decode_text(path.read_bytes()))
        add(''.join(parser.parts), {'type': 'html', 'section': 'body'})
    elif suffix == '.epub':
        with zipfile.ZipFile(path) as archive:
            for name in archive.namelist():
                if Path(name).suffix.lower() in ('.html', '.htm', '.xhtml'):
                    parser = StaticHTML()
                    parser.feed(decode_text(archive.read(name)))
                    add(''.join(parser.parts), {'type': 'epub', 'chapter': name})
    if not sections:
        if warnings:
            raise SourceError('OCR_REQUIRED_OR_FAILED', '未取得可引用正文；' + warnings[0], 422)
        raise SourceError('NO_EXTRACTABLE_TEXT', '文件中未找到可引用的正文')
    return sections, warnings
