import { paths } from '../../app/paths.js';

export const ROLES = Object.freeze({ PASSENGER: 'PASSENGER', ADMIN: 'ADMIN' });

export function homeFor(role) {
  return role === ROLES.ADMIN ? paths.admin() : paths.home();
}

const isAdminPath = (pathname) => pathname === '/admin' || pathname.startsWith('/admin/');
const AUTH_PAGES = [paths.login(), paths.register()];

export function redirectAfterLogin(from, role) {
  const pathname = from?.pathname;
  if (!pathname || AUTH_PAGES.includes(pathname)) return homeFor(role);
  if (isAdminPath(pathname) !== (role === ROLES.ADMIN)) return homeFor(role);
  return pathname + (from.search ?? '');
}
