/** The bare domain in what someone typed or a service returned: "https://www.Acme.com/about" is acme.com. Null when there is none. */
export function companyDomain(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const host = value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^[^/@]*@/, "").split(/[/?#:]/)[0].replace(/^www\./, "").replace(/\.$/, "");
  return host.length <= 253 && /^(?=.*[a-z])(?:[a-z0-9\u0080-\uffff](?:[a-z0-9\u0080-\uffff-]{0,61}[a-z0-9\u0080-\uffff])?\.)+[a-z0-9\u0080-\uffff-]{2,63}$/.test(host) ? host : null;
}
