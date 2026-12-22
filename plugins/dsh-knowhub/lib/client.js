window.__ModuleLoader__.load({id:"dsh-knowhub",factory:(require)=>{var module={exports:{}};var exports=module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.jsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_react2 = __toESM(require("react"), 1);
var import_react_dom = require("react-dom");

// src/config.js
function rootUrl(value, field) {
  const parsed = new URL(value);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
    throw new Error(`${field} must be an HTTP(S) root URL without credentials`);
  }
  return parsed.origin;
}
function resolveConfig(input = {}) {
  const appUrl = rootUrl(input.appUrl ?? "http://127.0.0.1:18640", "appUrl");
  const probeUrl = rootUrl(input.probeUrl ?? appUrl, "probeUrl");
  const timeoutMs = input.timeoutMs ?? 4e3;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 3e4) {
    throw new Error("timeoutMs must be an integer between 100 and 30000");
  }
  const order = input.order ?? 36;
  if (!Number.isFinite(order)) throw new Error("order must be a finite number");
  return {
    enabled: input.enabled !== false,
    label: String(input.label ?? "KnowHub"),
    order,
    appUrl,
    probeUrl,
    timeoutMs,
    accountFile: input.accountFile ?? "",
    workspacePath: input.workspacePath ?? "",
    projectName: input.projectName ?? "KnowHub",
    desktopEnabled: input.desktopEnabled === true
  };
}

// src/project-entry.js
var rowSelector = '[role="treeitem"][aria-expanded][draggable="true"]';
function canonicalPath(value) {
  const path = value.replaceAll("\\", "/").replace(/\/+$/, "");
  return /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path;
}
function bindProjectEntry({ root, workspaces, workspacePath, open }) {
  let labels = /* @__PURE__ */ new Map();
  function clear() {
    for (const [label, original] of labels) {
      for (const [name2, value] of Object.entries(original)) {
        if (value === null) label.removeAttribute(name2);
        else label.setAttribute(name2, value);
      }
    }
    labels = /* @__PURE__ */ new Map();
  }
  function refresh() {
    clear();
    const items = workspaces.getSnapshot().items;
    const projects = items.filter((item) => canonicalPath(item.path) === canonicalPath(workspacePath));
    if (projects.length !== 1) return;
    const project = projects[0];
    const candidates = [...root.querySelectorAll(rowSelector)].flatMap((row) => {
      if (row.getAttribute("data-row-key") !== `workspace:${project.workspaceId}`) return [];
      const spans = [...row.children];
      if (spans.length !== 4 || spans.some((child) => child.tagName !== "SPAN")) return [];
      const label2 = spans[2];
      if (label2.children.length !== 1 || label2.firstElementChild.tagName !== "SPAN") return [];
      return [label2];
    });
    if (candidates.length !== 1) return;
    const label = candidates[0];
    labels.set(label, Object.fromEntries(["role", "tabindex", "title", "data-knowhub-project"].map((name2) => [name2, label.getAttribute(name2)])));
    label.setAttribute("role", "button");
    label.setAttribute("tabindex", "0");
    label.setAttribute("title", "\u6253\u5F00 KnowHub \u9879\u76EE\uFF1B\u5DE6\u4FA7\u7BAD\u5934\u5C55\u5F00\u6216\u6536\u8D77\u4F1A\u8BDD");
    label.setAttribute("data-knowhub-project", project.workspaceId);
  }
  function activate(event) {
    if (event.type === "keydown" && !["Enter", " "].includes(event.key)) return;
    if (event.type === "click" && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
    const label = [...labels.keys()].find((item) => item.contains(event.target));
    if (!label) return;
    event.preventDefault();
    event.stopPropagation();
    open(label);
  }
  const observer = new MutationObserver(refresh);
  observer.observe(root, { subtree: true, childList: true, characterData: true });
  const unsubscribe = workspaces.subscribe(refresh);
  root.addEventListener("click", activate, true);
  root.addEventListener("keydown", activate, true);
  refresh();
  return () => {
    observer.disconnect();
    unsubscribe();
    clear();
    root.removeEventListener("click", activate, true);
    root.removeEventListener("keydown", activate, true);
  };
}

// src/desktop-view.jsx
var import_react = __toESM(require("react"), 1);
function DesktopView({ launchUrl, appUrl, workspaceId, onExpired, onError }) {
  const mount = (0, import_react.useRef)(null);
  const callbacks = (0, import_react.useRef)({ onExpired, onError });
  callbacks.current = { onExpired, onError };
  (0, import_react.useEffect)(() => {
    let disposed = false, guest, lease, releaseLinks;
    const api = window.dshDesktop.browser;
    const cleanup = () => {
      releaseLinks?.();
      guest?.remove();
      if (lease) void api.release(lease.lease).catch(() => {
      });
    };
    void api.acquire(`knowhub:${workspaceId || appUrl}`).then((result) => {
      lease = result;
      if (disposed) {
        cleanup();
        return;
      }
      guest = document.createElement("webview");
      guest.setAttribute("partition", lease.partition);
      guest.setAttribute("src", `about:blank#${lease.lease}`);
      guest.setAttribute("title", "KnowHub \u684C\u9762\u77E5\u8BC6\u5E93");
      guest.style.cssText = "display:flex;width:100%;height:100%;border:0";
      let started = false;
      guest.addEventListener("dom-ready", () => {
        if (started) return;
        started = true;
        void guest.loadURL(launchUrl).catch(() => {
          if (!disposed) callbacks.current.onError();
        });
      });
      guest.addEventListener("did-fail-load", (event) => {
        if (event.isMainFrame && event.errorCode !== -3 && !disposed) callbacks.current.onError();
      });
      guest.addEventListener("did-navigate", (event) => {
        if (event.url === `${appUrl}/dsh-desktop/expired`) callbacks.current.onExpired();
      });
      guest.addEventListener("render-process-gone", () => callbacks.current.onError());
      releaseLinks = api.onOpenRequested(lease.lease, (url) => {
        if (new URL(url).origin === appUrl) void guest.loadURL(url).catch(() => callbacks.current.onError());
      });
      mount.current.appendChild(guest);
    }).catch(() => {
      if (!disposed) callbacks.current.onError();
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, [launchUrl, appUrl, workspaceId]);
  return /* @__PURE__ */ import_react.default.createElement("div", { ref: mount, className: "dsh-kh-frame", style: { display: "flex" } });
}

// src/client.jsx
var name = "knowhub-client";
var inject = ["slots", "workspaces"];
var styles = `
.dsh-kh-entry{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;border:0;border-radius:8px;background:transparent;color:inherit;cursor:pointer;font:inherit;text-align:left}
.dsh-kh-entry:hover{background:rgba(128,128,128,.12)}
[data-knowhub-project]{cursor:pointer}[data-knowhub-project]:focus-visible{outline:2px solid #4c83be;outline-offset:2px;border-radius:3px}
.dsh-kh-workspace{box-sizing:border-box;position:fixed;inset:12px;margin:0;width:calc(100vw - 24px);height:calc(100dvh - 24px);max-width:none;max-height:none;border:1px solid #d9e0e7;border-radius:12px;padding:0;background:#fff;color:#243044;box-shadow:0 16px 64px #0003;overflow:hidden}
.dsh-kh-workspace::backdrop{background:#17233466}
.dsh-kh-shell{height:100%;display:flex;flex-direction:column;font:14px system-ui,sans-serif}
.dsh-kh-header{display:flex;align-items:center;gap:14px;padding:10px 16px;border-bottom:1px solid #e5e9ee;flex-wrap:wrap}
.dsh-kh-title{font-weight:650;margin-right:auto}.dsh-kh-status{font-size:12px;color:#69788b}
.dsh-kh-header button,.dsh-kh-warning button{border:1px solid #d5dde6;border-radius:6px;padding:6px 12px;background:#fff;color:#243044;cursor:pointer;font:inherit}
.dsh-kh-header a{color:#365c86;text-decoration:none}.dsh-kh-frame{width:100%;border:0;flex:1;min-height:0;background:white}
.dsh-kh-warning{padding:16px 20px;background:#fff8e9;color:#745323;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.dsh-kh-empty{padding:40px;color:#69788b}.dsh-kh-entry:focus-visible,.dsh-kh-header button:focus-visible{outline:2px solid #4c83be;outline-offset:2px}
@media(max-width:640px){.dsh-kh-workspace{inset:0;border-radius:0;width:100vw;height:100dvh}.dsh-kh-header{padding:10px;gap:10px}.dsh-kh-status{display:none}}
`;
function KnowHubEntry({ wide, config, workspaces }) {
  const dialog = (0, import_react2.useRef)(null);
  const opener = (0, import_react2.useRef)(null);
  const [open, setOpen] = (0, import_react2.useState)(false);
  const [visited, setVisited] = (0, import_react2.useState)(false);
  const [status, setStatus] = (0, import_react2.useState)("checking");
  const [appUrl, setAppUrl] = (0, import_react2.useState)(null);
  const [revision, setRevision] = (0, import_react2.useState)(0);
  const [check, setCheck] = (0, import_react2.useState)(0);
  const frame = (0, import_react2.useRef)(null);
  const projectOpener = (0, import_react2.useRef)(null);
  const desktop = window.location.protocol === "dsh-app:" && Boolean(window.dshDesktop?.browser);
  const [desktopLaunch, setDesktopLaunch] = (0, import_react2.useState)(null);
  const [workspaceId, setWorkspaceId] = (0, import_react2.useState)(null);
  const desktopConnected = (0, import_react2.useRef)(false);
  const renewals = (0, import_react2.useRef)(0);
  (0, import_react2.useEffect)(() => {
    const controller = new AbortController();
    let dispose;
    fetch("/api/knowhub-plugin/project", { credentials: "same-origin", signal: controller.signal }).then(async (response) => {
      if (!response.ok) return;
      const project = await response.json();
      if (controller.signal.aborted || !project.workspacePath) return;
      dispose = bindProjectEntry({
        root: document,
        workspaces,
        workspacePath: project.workspacePath,
        open: (label) => {
          projectOpener.current = label;
          setOpen(true);
        }
      });
    }).catch(() => {
    });
    return () => {
      controller.abort();
      dispose?.();
    };
  }, [workspaces]);
  (0, import_react2.useEffect)(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current.open) {
      dialog.current.close();
      (projectOpener.current?.isConnected ? projectOpener.current : opener.current)?.focus();
    }
  }, [open]);
  (0, import_react2.useEffect)(() => {
    if (!open) return;
    const controller = new AbortController();
    setStatus("checking");
    if (desktop) {
      if (desktopConnected.current) {
        setStatus("ready");
        return () => controller.abort();
      }
      fetch("/api/knowhub-plugin/connect-desktop", { method: "POST", credentials: "same-origin", signal: controller.signal }).then(async (response) => {
        if (!response.ok) throw new Error("Desktop connection unavailable");
        const data = await response.json();
        if (controller.signal.aborted) return;
        const origin = resolveConfig({ appUrl: data.appUrl }).appUrl;
        const url = new URL(data.launchUrl);
        if (url.origin !== origin || url.pathname !== "/dsh-desktop" || !url.hash) throw new Error("Invalid handoff");
        setAppUrl(origin);
        setWorkspaceId(data.workspaceId);
        setDesktopLaunch(url.href);
        desktopConnected.current = true;
        setVisited(true);
        setStatus("ready");
      }).catch(() => {
        if (!controller.signal.aborted) setStatus("unavailable");
      });
      return () => controller.abort();
    }
    fetch("/api/knowhub-plugin/status", { credentials: "same-origin", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Unavailable");
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!["ready", "embedding_disabled", "unavailable"].includes(data.state)) throw new Error("Invalid status");
      setAppUrl(resolveConfig({ appUrl: data.appUrl }).appUrl);
      if (data.state === "ready") {
        const session = await fetch("/api/knowhub-plugin/connect", {
          method: "POST",
          credentials: "same-origin",
          signal: controller.signal
        });
        if (!session.ok) throw new Error("Project session unavailable");
        if (controller.signal.aborted) return;
        setVisited(true);
      }
      setStatus(data.state);
    }).catch(() => {
      if (!controller.signal.aborted) setStatus("unavailable");
    });
    return () => controller.abort();
  }, [open, check, desktop]);
  (0, import_react2.useEffect)(() => {
    const renew = (event) => {
      if (!appUrl || event.origin !== appUrl || event.source !== frame.current?.contentWindow || event.data?.type !== "knowhub:session-required") return;
      void fetch("/api/knowhub-plugin/connect", { method: "POST", credentials: "same-origin" }).then((response) => {
        if (!response.ok) throw new Error("Session unavailable");
        setRevision((v) => v + 1);
      }).catch(() => setStatus("unavailable"));
    };
    window.addEventListener("message", renew);
    return () => window.removeEventListener("message", renew);
  }, [appUrl]);
  const message = status === "embedding_disabled" ? "KnowHub \u5DF2\u542F\u52A8\uFF0C\u4F46\u5C1A\u672A\u5141\u8BB8\u5F53\u524D DSH \u5D4C\u5165\u3002\u8BF7\u914D\u7F6E\u53D7\u4FE1\u4EFB\u6765\u6E90\u5E76\u91CD\u542F KnowHub\u3002" : "\u6682\u65F6\u65E0\u6CD5\u6253\u5F00 KnowHub \u9879\u76EE\uFF0C\u8BF7\u91CD\u8BD5\uFF1B\u82E5\u6301\u7EED\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u548C DSH \u9879\u76EE\u8FDE\u63A5\u914D\u7F6E\u3002";
  return /* @__PURE__ */ import_react2.default.createElement(import_react2.default.Fragment, null, /* @__PURE__ */ import_react2.default.createElement("button", { ref: opener, className: "dsh-kh-entry", "aria-label": "\u6253\u5F00 KnowHub", title: "KnowHub \u77E5\u8BC6\u5E93", onClick: () => {
    projectOpener.current = null;
    setOpen(true);
  } }, /* @__PURE__ */ import_react2.default.createElement("svg", { width: "19", height: "19", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7", "aria-hidden": "true" }, /* @__PURE__ */ import_react2.default.createElement("path", { d: "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15" })), wide !== false && /* @__PURE__ */ import_react2.default.createElement("span", null, config.label)), (0, import_react_dom.createPortal)(/* @__PURE__ */ import_react2.default.createElement(
    "dialog",
    {
      ref: dialog,
      className: "dsh-kh-workspace",
      "aria-label": "KnowHub \u5DE5\u4F5C\u533A",
      onCancel: (event) => {
        event.preventDefault();
        setOpen(false);
      }
    },
    /* @__PURE__ */ import_react2.default.createElement("div", { className: "dsh-kh-shell" }, /* @__PURE__ */ import_react2.default.createElement("header", { className: "dsh-kh-header" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "dsh-kh-title" }, "KnowHub"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "dsh-kh-status" }, status === "checking" ? "\u6B63\u5728\u6253\u5F00\u9879\u76EE\u2026" : status === "ready" ? "KnowHub \u9879\u76EE \xB7 \u5DF2\u8FDE\u63A5 DSH" : "\u9879\u76EE\u6682\u65F6\u65E0\u6CD5\u8FDE\u63A5"), appUrl && /* @__PURE__ */ import_react2.default.createElement("a", { href: appUrl, target: "_blank", rel: "noopener noreferrer" }, "\u72EC\u7ACB\u6253\u5F00"), /* @__PURE__ */ import_react2.default.createElement("button", { onClick: () => {
      desktopConnected.current = false;
      renewals.current = 0;
      setRevision((v) => v + 1);
      setCheck((v) => v + 1);
    } }, "\u91CD\u65B0\u52A0\u8F7D"), /* @__PURE__ */ import_react2.default.createElement("button", { onClick: () => setOpen(false) }, "\u8FD4\u56DE DSH")), ["embedding_disabled", "unavailable"].includes(status) && /* @__PURE__ */ import_react2.default.createElement("div", { className: "dsh-kh-warning", role: "alert" }, /* @__PURE__ */ import_react2.default.createElement("span", null, message), /* @__PURE__ */ import_react2.default.createElement("button", { onClick: () => {
      desktopConnected.current = false;
      renewals.current = 0;
      setCheck((v) => v + 1);
    } }, "\u91CD\u8BD5\u8FDE\u63A5")), !visited && /* @__PURE__ */ import_react2.default.createElement("div", { className: "dsh-kh-empty" }, status === "checking" ? "\u6B63\u5728\u8FDE\u63A5\u77E5\u8BC6\u5E93\u2026" : "\u8FDE\u63A5\u5B8C\u6210\u540E\u53EF\u5728\u8FD9\u91CC\u4F7F\u7528\u77E5\u8BC6\u5E93\u3001\u95EE\u7B54\u3001\u884C\u4E1A\u70ED\u70B9\u548C\u7FFB\u8BD1\u6717\u8BFB\u3002"), visited && appUrl && desktop && desktopLaunch && /* @__PURE__ */ import_react2.default.createElement(
      DesktopView,
      {
        launchUrl: desktopLaunch,
        appUrl,
        workspaceId,
        onError: () => {
          desktopConnected.current = false;
          setStatus("unavailable");
        },
        onExpired: () => {
          desktopConnected.current = false;
          if (++renewals.current > 2) {
            setStatus("unavailable");
            return;
          }
          setCheck((v) => v + 1);
        }
      }
    ), visited && appUrl && !desktop && /* @__PURE__ */ import_react2.default.createElement(
      "iframe",
      {
        ref: frame,
        key: revision,
        title: "KnowHub \u77E5\u8BC6\u5E93",
        className: "dsh-kh-frame",
        src: `${appUrl}/?embed=dsh&parentOrigin=${encodeURIComponent(window.location.origin)}`,
        allow: "autoplay; clipboard-write",
        referrerPolicy: "same-origin"
      }
    ))
  ), document.body));
}
function apply(ctx, input) {
  const config = resolveConfig(input);
  if (!config.enabled) return;
  ctx.effect(() => {
    const element = document.createElement("style");
    element.textContent = styles;
    document.head.appendChild(element);
    return () => element.remove();
  }, "knowhub: styles");
  ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
    name: "sidebar.footer.action",
    id: "knowhub",
    order: config.order
  }, (props) => /* @__PURE__ */ import_react2.default.createElement(KnowHubEntry, { ...props, config, workspaces: ctx.workspaces.list })));
}
return module.exports;}});
