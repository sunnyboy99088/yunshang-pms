import { onRequestPost as loginPost } from "../functions/api/auth/login.js";
import { onRequestGet as meGet } from "../functions/api/auth/me.js";
import { onRequestPost as logoutPost } from "../functions/api/auth/logout.js";
import { onRequestGet as usersGet, onRequestPost as usersPost } from "../functions/api/users.js";
import { onRequestGet as bootstrapGet, onRequestPost as bootstrapPost } from "../functions/api/bootstrap.js";
import {
  onRequestOptions as meituanOptions,
  onRequestPost as meituanPost
} from "../functions/api/sync/meituan.js";
import {
  onRequestOptions as ctripOptions,
  onRequestPost as ctripPost
} from "../functions/api/sync/ctrip.js";

function jsonError(error, status = 500) {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function methodNotAllowed() {
  return jsonError("不支持的请求方法", 405);
}

function normalizePathname(rawPathname) {
  if (!rawPathname || rawPathname === "/") return "/";
  return rawPathname.replace(/\/+$/, "") || "/";
}

async function dispatchApi(pathname, context) {
  const method = context.request.method.toUpperCase();

  if (pathname === "/api/auth/login") {
    if (method === "POST") return await loginPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/auth/me") {
    if (method === "GET") return await meGet(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/auth/logout") {
    if (method === "POST") return await logoutPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/users") {
    if (method === "GET") return await usersGet(context);
    if (method === "POST") return await usersPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/bootstrap") {
    if (method === "GET") return await bootstrapGet(context);
    if (method === "POST") return await bootstrapPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/sync/meituan") {
    if (method === "OPTIONS") return await meituanOptions(context);
    if (method === "POST") return await meituanPost(context);
    return methodNotAllowed();
  }

  if (pathname === "/api/sync/ctrip") {
    if (method === "OPTIONS") return await ctripOptions(context);
    if (method === "POST") return await ctripPost(context);
    return methodNotAllowed();
  }

  return jsonError("接口不存在", 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = normalizePathname(url.pathname);
    const context = { request, env, ctx };

    if (pathname.startsWith("/api/")) {
      try {
        return await dispatchApi(pathname, context);
      } catch (err) {
        console.error("API 路由执行异常:", err);
        return jsonError(err?.message || "服务器内部错误", 500);
      }
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return await env.ASSETS.fetch(request);
    }

    return new Response("未配置静态资源绑定 ASSETS", { status: 500 });
  }
};
