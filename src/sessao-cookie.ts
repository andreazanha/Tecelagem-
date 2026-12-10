import { COOKIE_SESSAO } from "./sessao";

export const setCookieSessao = (token: string) => `${COOKIE_SESSAO}=${encodeURIComponent(token)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`;
export const apagarCookieSessao = () => `${COOKIE_SESSAO}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
