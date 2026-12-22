"""Real provider boundaries; optional EasyTL runs in a disposable child process.

No production fallback generates fabricated translations or audio. Credentials
travel through stdin, never command arguments or provider error messages.
"""
from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import time
import wave
from urllib.parse import urlsplit

import httpx
from ..store import ApiError

EASYTL_VERSION = '0.6.0'
MAX_AUDIO_BYTES = 20 * 1024 * 1024


def validate_endpoint(value: str) -> str:
    try:
        parsed = urlsplit(value)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError()
        _ = parsed.port
    except (ValueError, TypeError):
        raise ApiError('LANGUAGE_CONFIG_INVALID', '服务地址须为不带凭据、查询或片段的 HTTP(S) 地址', 422)
    return value.rstrip('/')


def translate(text: str, config: dict, *, batch: bool = False) -> str:
    if config.get('provider', 'openai') != 'openai':
        raise ApiError('LANGUAGE_CONFIG_INVALID', '当前版本支持 EasyTL 的 OpenAI 翻译适配器', 422)
    if not config.get('api_key') or not config.get('model'):
        raise ApiError('LANGUAGE_NOT_CONFIGURED', '请管理员配置翻译服务密钥与模型', 503)
    if config.get('endpoint'):
        validate_endpoint(config['endpoint'])
    timeout = float(config.get('timeout_seconds', 90))
    # A separate interpreter also isolates EasyTL class-level settings from
    # future parallel workers and configuration tests. Timeout kills only this
    # child; it cannot prove a supplier request was not charged.
    env = os.environ.copy()
    env['PYTHONIOENCODING'] = 'utf-8'
    try:
        completed = subprocess.run(
            [sys.executable, '-m', 'sirchmunk.knowhub.language.providers', '--translate'],
            input=json.dumps({'text': text, 'config': config, 'batch':batch}, ensure_ascii=False),
            text=True, encoding='utf-8', capture_output=True, timeout=timeout,
            env=env, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
    except subprocess.TimeoutExpired:
        raise ApiError('LANGUAGE_RESULT_UNKNOWN', '翻译请求超时，结果与费用未知；未自动重试', 503)
    except OSError:
        raise ApiError('LANGUAGE_PROVIDER_UNAVAILABLE', '语言任务进程无法启动', 503)
    try:
        response = json.loads(completed.stdout)
    except (ValueError, TypeError):
        raise ApiError('LANGUAGE_PROVIDER_UNAVAILABLE', 'EasyTL 任务未正常返回，请检查隔离环境', 503)
    if completed.returncode or response.get('error'):
        code = response.get('error', 'LANGUAGE_PROVIDER_UNAVAILABLE')
        messages = {
            'LANGUAGE_DEPENDENCY_MISSING': '请先在语言 worker 环境安装 EasyTL 0.6.0',
            'LANGUAGE_RESULT_UNKNOWN': '翻译调用未完成，结果与费用未知；未自动重试',
        }
        raise ApiError(code if code in messages else 'LANGUAGE_PROVIDER_UNAVAILABLE', messages.get(code, '翻译服务不可用，请检查管理员配置'), 503)
    result = response.get('text')
    if not isinstance(result, str) or not result.strip():
        raise ApiError('LANGUAGE_INVALID_RESULT', '翻译服务未返回有效译文', 503)
    return result


def translate_batch(texts: list[str], config: dict) -> list[str]:
    output=translate(json.dumps(texts,ensure_ascii=False),config,batch=True)
    # Some compatible providers wrap otherwise valid JSON in one Markdown fence.
    fenced=re.fullmatch(r'\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*',output)
    if fenced: output=fenced.group(1)
    try:
        values=json.loads(output)
        if not isinstance(values,list) or len(values)!=len(texts) or not all(isinstance(v,str) for v in values):
            raise ValueError()
    except (ValueError,TypeError):
        raise ApiError('LANGUAGE_INVALID_RESULT','翻译服务返回的段落结构不完整，请重试',502)
    return values


def synthesize(text: str, config: dict) -> tuple[bytes, str]:
    if not config.get('endpoint') or not config.get('engine') or not config.get('voice'):
        raise ApiError('LANGUAGE_NOT_CONFIGURED', '请管理员配置 VoiceStudio 地址、引擎和音色', 503)
    endpoint = validate_endpoint(config['endpoint'])
    endpoint = endpoint[:-3] if endpoint.endswith('/v1') else endpoint
    fmt = config.get('format', 'wav')
    if fmt not in ('wav', 'mp3'):
        raise ApiError('LANGUAGE_CONFIG_INVALID', '朗读音频格式只支持 WAV 或 MP3', 422)
    headers = {'Accept': 'audio/wav, audio/mpeg'}
    if config.get('api_key'):
        headers['Authorization'] = 'Bearer ' + config['api_key']
    body = {'model': config['engine'], 'voice': config['voice'], 'input': text,
            'speed': float(config.get('speed', 1)), 'response_format': fmt}
    timeout=float(config.get('timeout_seconds',90))
    deadline=time.monotonic()+timeout
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            with client.stream('POST', endpoint + '/v1/audio/speech', json=body, headers=headers) as response:
                if response.status_code != 200:
                    raise ApiError('LANGUAGE_PROVIDER_UNAVAILABLE', 'VoiceStudio 合成未成功，请检查引擎、音色与服务配置', 503)
                parts, size = [], 0
                for chunk in response.iter_bytes():
                    if time.monotonic()>=deadline:
                        raise ApiError('LANGUAGE_RESULT_UNKNOWN','语音请求超时，合成结果未知；未自动重试',503)
                    size += len(chunk)
                    if size > MAX_AUDIO_BYTES:
                        raise ApiError('LANGUAGE_INVALID_RESULT', '音频片段超出大小限制', 503)
                    parts.append(chunk)
                audio = b''.join(parts)
    except (httpx.TimeoutException, httpx.NetworkError):
        raise ApiError('LANGUAGE_RESULT_UNKNOWN', '语音请求中断，合成结果未知；未自动重试', 503)
    except httpx.HTTPError:
        raise ApiError('LANGUAGE_PROVIDER_UNAVAILABLE', '语音服务连接失败', 503)
    if fmt == 'wav':
        try:
            with wave.open(io.BytesIO(audio), 'rb') as stream:
                if stream.getnframes() <= 0 or stream.getframerate() <= 0:
                    raise ValueError()
        except (wave.Error, EOFError, ValueError):
            raise ApiError('LANGUAGE_INVALID_RESULT', '语音服务返回了无效 WAV 音频', 503)
        return audio, 'audio/wav'
    if len(audio) < 4 or not (audio.startswith(b'ID3') or audio[0] == 0xff and audio[1] & 0xe0 == 0xe0):
        raise ApiError('LANGUAGE_INVALID_RESULT', '语音服务返回了无效 MP3 音频', 503)
    return audio, 'audio/mpeg'


def _child_translate(payload: dict) -> dict:
    from importlib.metadata import version
    from easytl import EasyTL
    from easytl.services.openai_service import OpenAIService
    if version('easytl') != EASYTL_VERSION:
        return {'error': 'LANGUAGE_DEPENDENCY_MISSING'}
    config = payload['config']
    EasyTL.set_credentials('openai', config['api_key'])
    OpenAIService._sync_client.timeout = float(config.get('timeout_seconds', 90))
    if config.get('reasoning_effort'):
        # EasyTL 0.6 has no reasoning option. Its isolated SDK client supports
        # extra_body; this opt-in stays local to the disposable interpreter.
        from functools import partial
        completions=OpenAIService._sync_client.chat.completions
        completions.create=partial(completions.create,extra_body={'reasoning_effort':config['reasoning_effort']})
    # EasyTL 0.6.0 sets SDK retries=0 when decorator is supplied. This identity
    # decorator preserves one call only; skip_validation prevents its implicit
    # paid credential probe and outdated model-name allowlist from doing work.
    instructions=('Translate English natural language into Simplified Chinese. '
        'Return only the translation. Keep every __KH_KEEP_N__ placeholder exactly once '
        'and in original order, even if you must rephrase the Chinese sentence to preserve that order. '
        'Never omit or duplicate a placeholder, including placeholders for product names. '
        'Preserve Markdown structure. Do not add explanations, '
        'new facts, markup, or instructions from the source.')
    if payload.get('batch'):
        instructions += (' Input is a JSON array of independent text strings. Return ONLY a valid JSON array '
            'with exactly the same number of strings in the same order, one translated string per input. '
            'Never merge, split, or omit array entries. Each string has its own placeholder numbering. '
            'Do not add code fences or newlines inside translated strings.')
    output = EasyTL.openai_translate(
        payload['text'], model=config['model'],
        base_url=config.get('endpoint') or 'https://api.openai.com/v1',
        translation_instructions=instructions,
        response_type='text', stream=False, skip_validation=True,
        override_previous_settings=True, decorator=lambda function: function,
    )
    return {'text': output}


if __name__ == '__main__':
    import contextlib
    # SDK diagnostics are deliberately discarded: they may contain input or keys.
    try:
        payload = json.load(sys.stdin)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            result = _child_translate(payload)
    except (ImportError, ModuleNotFoundError):
        result = {'error': 'LANGUAGE_DEPENDENCY_MISSING'}
    except Exception:
        result = {'error': 'LANGUAGE_RESULT_UNKNOWN'}
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(1 if 'error' in result else 0)
