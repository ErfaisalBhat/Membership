// The loading screen shown in a new tab while its file (ID card, receipt) is being prepared.
// The tab is a blank page of its own, without the app's stylesheet, so the styles are here.
// The bar shows that work is going on, not a percentage: the server does not report progress.

const CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 24px; background: #f8fafc; color: #0f172a;
    font-family: "Inter", "Segoe UI", Roboto, Tahoma, Arial, sans-serif;
  }
  .box {
    width: 100%; max-width: 380px; padding: 32px 28px; text-align: center; background: #fff;
    border: 1px solid #e2e8f0; border-top: 4px solid #1f3a68; border-radius: 8px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, .08);
  }
  h1 { margin: 0; font-size: 18px; font-weight: 600; }
  p { margin: 8px 0 0; font-size: 14px; line-height: 1.5; color: #64748b; }
  .track { position: relative; height: 6px; margin-top: 24px; overflow: hidden; border-radius: 3px; background: #d9e3f2; }
  .bar { position: absolute; top: 0; bottom: 0; left: 0; width: 40%; border-radius: 3px; background: #1f3a68; animation: slide 1.4s ease-in-out infinite; }
  @keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
  @media (prefers-reduced-motion: reduce) {
    .bar { width: 100%; animation: fade 2s ease-in-out infinite; }
    @keyframes fade { 50% { opacity: .4; } }
  }
`;

// what: "ID card", "receipt" ...
export function showLoading(win, what) {
  const doc = win.document;
  const add = (parent, tag, { className = "", text = "" } = {}) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  doc.title = `Preparing ${what}…`;
  doc.documentElement.lang = "en";
  const viewport = add(doc.head, "meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  add(doc.head, "style", { text: CSS });

  const box = add(doc.body, "div", { className: "box" });
  box.setAttribute("role", "status");
  add(box, "h1", { text: `Preparing ${what}` });
  add(box, "p", { text: "This may take a few seconds. It will open here automatically." });
  add(add(box, "div", { className: "track" }), "div", { className: "bar" });
}
