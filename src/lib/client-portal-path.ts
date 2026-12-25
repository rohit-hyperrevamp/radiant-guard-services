/** True on the client login pages only: the staff layout, caches and session code stay out of them. */
export function isClientPortalPath(pathname: string): boolean {
  return pathname === "/client" || pathname.startsWith("/client/");
}
