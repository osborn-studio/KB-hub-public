"""Run with: python -m sirchmunk.knowhub.language.worker --data-dir PATH."""
import argparse
import asyncio
import logging
import os
from pathlib import Path

from ..store import Store
from ..database import configuration, prepare_runtime
from .service import LanguageService


async def run(data_dir,once=False):
    # No bootstrap or create_app: a worker must never reset chat/ingestion state.
    if configuration(data_dir).get('engine') != 'postgresql' and not (Path(data_dir)/'knowhub.sqlite').is_file():
        raise SystemExit('KnowHub data directory has no database; start the product first.')
    store=Store(data_dir)
    service=LanguageService(store)
    try:
        async def consume():
            while True:
                worked=await service.process_one()
                if once: return
                await asyncio.sleep(0.05 if worked else 0.5)
        # Bounded independent slots prevent a long translation blocking speech.
        slots=1 if once else max(1,min(4,int(os.getenv('KNOWHUB_LANGUAGE_CONCURRENCY','2'))))
        workers=[asyncio.create_task(consume()) for _ in range(slots)]
        try:
            await asyncio.gather(*workers)
        finally:
            for task in workers: task.cancel()
            await asyncio.gather(*workers,return_exceptions=True)
    finally:
        service.storage.close()
        store.close()


def main():
    parser=argparse.ArgumentParser(description='KnowHub translation and speech worker')
    parser.add_argument('--data-dir',default=os.getenv('KNOWHUB_DATA_DIR',str(Path.home()/'.knowhub')))
    parser.add_argument('--once',action='store_true',help='Process at most one queued task')
    parser.add_argument('--sqlite-demo',action='store_true',help='Only for an imported portable SQLite demo')
    args=parser.parse_args()
    try:
        prepare_runtime(args.data_dir, sqlite_demo=args.sqlite_demo)
    except RuntimeError as exc:
        parser.error(str(exc))
    logging.basicConfig(level=logging.INFO)
    try:
        asyncio.run(run(args.data_dir,args.once))
    except KeyboardInterrupt:
        pass


if __name__=='__main__':
    main()
