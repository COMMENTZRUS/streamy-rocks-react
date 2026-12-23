import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getSessionSecret,
  signSessionToken,
  verifySessionToken,
} from "./sessionToken.js";

export {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getSessionSecret,
  signSessionToken,
  verifySessionToken,
};

export async function createSession(payload) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE_NAME, signSessionToken(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE_NAME);
}

export async function getSession() {
  const jar = await cookies();
  const value = jar.get(SESSION_COOKIE_NAME)?.value;
  if (!value) return null;
  return verifySessionToken(value);
}
