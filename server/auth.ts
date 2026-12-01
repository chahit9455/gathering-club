import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export type UserRole = "admin" | "member";
const cookieName = "gatherer_session";
const sessionDurationSeconds = 60 * 60 * 12;

export function assertAuthConfiguration(): void {
  if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) {
    throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD must be configured.");
  }
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET must be set to a random value of at least 32 characters.");
  }
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const expectedUsername = process.env.ADMIN_USERNAME ?? "";
  const expectedPassword = process.env.ADMIN_PASSWORD ?? "";
  return constantTimeEqual(username.trim().toLowerCase(), expectedUsername.trim().toLowerCase()) &&
    constantTimeEqual(password, expectedPassword);
}

export function setSessionCookie(response: Response, role: UserRole): void {
  const expiresAt = Math.floor(Date.now() / 1000) + sessionDurationSeconds;
  const payload = `${role}.${expiresAt}`;
  const signature = sign(payload);
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${cookieName}=${payload}.${signature}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${sessionDurationSeconds}${secure}`,
  );
}

export function clearSessionCookie(response: Response): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${cookieName}=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0${secure}`,
  );
}

export function requireAuth(request: Request, response: Response, next: NextFunction): void {
  if (!getSessionRole(request)) {
    response.status(401).json({ error: "Please sign in to continue." });
    return;
  }
  next();
}

export function requireAdmin(request: Request, response: Response, next: NextFunction): void {
  if (getSessionRole(request) !== "admin") {
    response.status(403).json({ error: "Only workspace admins can make changes." });
    return;
  }
  next();
}

export function getSessionRole(request: Request): UserRole | null {
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return null;

  const token = cookieHeader.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  if (!token) return null;

  const [role, expiresAt, signature, ...extra] = token.split(".");
  if (extra.length || (role !== "admin" && role !== "member") || !expiresAt || !signature) return null;
  if (!/^\d+$/.test(expiresAt) || Number(expiresAt) <= Math.floor(Date.now() / 1000)) return null;

  const payload = `${role}.${expiresAt}`;
  return constantTimeEqual(signature, sign(payload)) ? role : null;
}

function sign(payload: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(payload).digest("base64url");
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash) && left === right;
}
