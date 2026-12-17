import type { Request, Response, RequestHandler } from "express";
import { check } from "./db";

const nativeOrigins = new Set(["https://localhost", "capacitor://localhost"]);
export const isNativeRequest = (req: Request) => nativeOrigins.has(req.headers.origin ?? "");
export const sessionCookie = "dd_session";

export function sessionToken(req: Request) {
  if (isNativeRequest(req)) return /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
  return /(?:^|;\s*)dd_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
}

export function issueSession(req: Request, res: Response, token: string, expires: Date) {
  if (isNativeRequest(req)) {
    res.setHeader("X-DairySync-Session", token);
  } else {
    res.cookie(sessionCookie, token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "strict", path: "/", expires,
    });
  }
}


export const nativeCors: RequestHandler = (req, res, next) => {
  res.vary("Origin");
  if (!isNativeRequest(req)) return next();
  check(!req.headers.cookie, "Native requests require bearer authentication", 403);
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin!);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Workspace");
  res.setHeader("Access-Control-Expose-Headers", "X-DairySync-Session, Retry-After");
  if (req.method === "OPTIONS") { res.sendStatus(204); return; }
  next();
};
