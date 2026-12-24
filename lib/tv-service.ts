// A TV signs in as its own service, which holds no role: it may see only the lists an admin's press shares with it. The name comes from the screen's id, so nothing can point it at another service.
export const tvService = (screenId: string): string => `svc_${screenId.replace(/^tvp_/, "").replaceAll("-", "")}`;
