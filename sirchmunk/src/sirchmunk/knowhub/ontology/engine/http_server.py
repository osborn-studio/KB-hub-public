"""Private-network transport for the existing bounded OWLAPI subprocess.

Deploy on an internal Docker network with no published port, read-only filesystem,
no capabilities, no-new-privileges, 384 MiB memory, 1 CPU and a bounded /tmp tmpfs.
Never mount the Docker socket or product data in this container.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import socket
import subprocess
import threading

SLOT=threading.BoundedSemaphore(1)
MAX_INPUT=4*1024*1024
MAX_OUTPUT=8*1024*1024
COMMAND=['java','-Xmx256m','-Djava.io.tmpdir=/tmp','-cp','/engine/classes:/engine/lib/*','Main']


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass  # Do not log user-provided ontology content or paths.

    def reply(self,status,body):
        if not isinstance(body,bytes):body=json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(200 if self.path=='/health' else 404,{'ready':self.path=='/health'})

    def do_POST(self):
        self.close_connection=True
        if self.path!='/run':
            self.reply(404,{'error':'NOT_FOUND'});return
        try:length=int(self.headers.get('Content-Length','-1'))
        except ValueError:length=-1
        if not 0<length<=MAX_INPUT:
            self.reply(413,{'error':'INPUT_SIZE'});return
        if not SLOT.acquire(blocking=False):
            self.reply(429,{'error':'BUSY'});return
        try:
            self.connection.settimeout(10)
            data=self.rfile.read(length)
            if len(data)!=length:
                self.reply(400,{'error':'INCOMPLETE_INPUT'});return
            result=subprocess.run(COMMAND,input=data,capture_output=True,timeout=30)
            if result.returncode or len(result.stdout)>MAX_OUTPUT:
                self.reply(503,{'error':'ENGINE_FAILED'});return
            self.reply(200,result.stdout)
        except (subprocess.TimeoutExpired,socket.timeout):
            self.reply(503,{'error':'ENGINE_TIMEOUT'})
        except OSError:
            self.reply(503,{'error':'ENGINE_UNAVAILABLE'})
        finally:SLOT.release()


if __name__=='__main__':
    ThreadingHTTPServer(('0.0.0.0',8080),Handler).serve_forever()
