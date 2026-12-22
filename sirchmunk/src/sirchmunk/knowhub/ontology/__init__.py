"""Optional OWL modeling plugin for KnowHub."""


def register(app, store):
    from .api import register as register_api
    register_api(app, store)
