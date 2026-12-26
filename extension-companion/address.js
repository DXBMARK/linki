// The one address this package was made for. It stands in the manifest and nowhere else.
export async function linki() { return `${chrome.runtime.getManifest().host_permissions[0].slice(0, -2)}/leadops/linki`; }
