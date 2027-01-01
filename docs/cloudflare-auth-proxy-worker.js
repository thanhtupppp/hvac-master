// Cloudflare Worker: Reverse proxy https://1fix.io.vn/__/auth/*
// -> https://hvac-master-33635.firebaseapp.com/__/auth/*
//
// Route to attach in Cloudflare Dashboard (1fix.io.vn -> Workers Routes):
//   Route:  1fix.io.vn/__/auth/*
//   Worker: hvac-auth-proxy

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const upstream = new URL(
      url.pathname + url.search,
      "https://hvac-master-33635.firebaseapp.com"
    );

    const headers = new Headers(request.headers);
    headers.set("Host", "hvac-master-33635.firebaseapp.com");

    const response = await fetch(upstream.toString(), {
      method: request.method,
      headers,
      body:
        request.method === "GET" || request.method === "HEAD"
          ? undefined
          : request.body,
      redirect: "manual",
    });

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  },
};
