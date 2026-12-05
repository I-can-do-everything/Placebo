/* The backtester used to live at "/". Shared links in the wild look like
   /#s=SPY&from=&to=&q=... (or carry the same keys in the query string).
   Send them to /app/ with the hash and query intact, before the landing page paints.

   Only a real session is forwarded: a q= value that decodes to a strategy-shaped object.
   Social sites append their own ?s=20 or ?t=... to shared URLs, and search engines may add
   ?q=..., so the mere presence of those keys must not skip the landing page. */
(function () {
  function looksLikeSession(part) {
    var m = /(?:^|[?#&])q=([A-Za-z0-9_\-]+)/.exec(part);
    if (!m) return false;
    try {
      var o = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))));
      return !!o && typeof o === 'object' && typeof o.name === 'string' && !!o.entry && !!o.exit;
    } catch (e) {
      return false;
    }
  }
  var l = window.location;
  if (looksLikeSession(l.hash) || looksLikeSession(l.search)) {
    document.documentElement.style.visibility = 'hidden';
    l.replace('/app/' + l.search + l.hash);
  }
})();
