/* Page-specific loading skeletons for the admin dashboard.
   admin.js calls window.skinwiseAdminSkeleton(view) while a page's data loads;
   each page gets placeholders shaped like its real content. */
(() => {
  function el(className, children = [], tag = "div") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    children.forEach((child) => node.append(child));
    return node;
  }
  const bar = (className = "") => el(`sk-bar ${className}`.trim(), [], "i");
  const repeat = (count, make) => Array.from({ length: count }, (_, index) => make(index));

  const head = () => el("sk-head", [
    el("sk-head-copy", [bar("sk-w-20 sk-h-10"), bar("sk-w-40 sk-h-32"), bar("sk-w-60"), bar("sk-w-45")]),
    bar("sk-btn"),
  ]);
  const stats = (count) => el("sk-stats", repeat(count, () => el("sk-card sk-stat", [bar("sk-w-30 sk-h-28"), bar("sk-w-60")])));
  const toolbar = (withFilter = true) => el("sk-toolbar", [
    el("sk-head-copy", [bar("sk-w-25 sk-h-14"), bar("sk-w-45")]),
    ...(withFilter ? [bar("sk-btn sk-btn-sm")] : []),
  ]);
  const table = (columns, rows) => el("sk-card sk-table", [
    toolbar(),
    el("sk-row sk-row-head", repeat(columns, () => bar("sk-h-8"))),
    ...repeat(rows, (index) => el("sk-row", repeat(columns, (col) => bar(col === 0 ? "sk-w-80" : (index + col) % 3 ? "sk-w-60" : "sk-w-40")))),
  ]);

  const userCards = (count) => el("sk-card-grid sk-grid-4", repeat(count, () => el("sk-card sk-user", [
    bar("sk-pill"),
    el("sk-avatar", [], "i"),
    bar("sk-w-45 sk-h-14 sk-center"),
    bar("sk-w-70 sk-center"),
    el("sk-metrics", [el("", [bar("sk-w-50 sk-h-8 sk-center"), bar("sk-w-70 sk-center")]), el("", [bar("sk-w-50 sk-h-8 sk-center"), bar("sk-w-30 sk-center")])]),
    el("sk-actions", [bar("sk-action"), bar("sk-action")]),
  ])));

  const productCards = (count) => el("sk-card-grid sk-grid-3", repeat(count, () => el("sk-card sk-product", [
    bar("sk-media"),
    bar("sk-w-30 sk-h-8"),
    bar("sk-w-70 sk-h-14"),
    bar("sk-w-90"),
    bar("sk-w-60"),
    el("sk-actions", [bar("sk-action"), bar("sk-action")]),
  ])));

  const reviewList = (count) => el("sk-card sk-list", [
    toolbar(),
    ...repeat(count, () => el("sk-review", [
      el("sk-avatar sk-avatar-sm", [], "i"),
      el("sk-review-body", [
        el("sk-review-top", [bar("sk-w-25 sk-h-12"), el("sk-stars", repeat(5, () => el("sk-star", [], "i")))]),
        bar("sk-w-90"), bar("sk-w-70"),
      ]),
      bar("sk-btn sk-btn-sm"),
    ])),
  ]);

  const scanResults = () => [
    el("sk-tabs", repeat(4, () => bar("sk-tab"))),
    stats(5),
    el("sk-charts", [
      el("sk-card sk-chart", [bar("sk-w-30 sk-h-14"), bar("sk-w-25"), el("sk-columns", repeat(30, (index) => {
        const column = bar("sk-column");
        column.style.setProperty("--h", `${18 + ((index * 37) % 70)}%`);
        return column;
      }))]),
      el("sk-card sk-chart", [bar("sk-w-25 sk-h-14"), bar("sk-w-45"), el("sk-hbars", repeat(5, (index) => el("sk-hbar", [
        bar("sk-w-80"), (() => { const fill = bar("sk-hbar-fill"); fill.style.setProperty("--w", `${92 - index * 16}%`); return fill; })(),
      ])))]),
    ]),
    table(8, 4),
  ];

  const settings = () => el("sk-settings", [
    el("sk-card sk-profile", [el("sk-avatar sk-avatar-lg", [], "i"), bar("sk-w-50 sk-h-14 sk-center"), bar("sk-w-70 sk-center"), bar("sk-pill sk-center")]),
    el("sk-card sk-form", [
      bar("sk-w-30 sk-h-14"),
      ...repeat(4, () => el("sk-field", [bar("sk-w-25 sk-h-8"), bar("sk-input")])),
      el("sk-actions sk-actions-end", [bar("sk-action"), bar("sk-action")]),
    ]),
  ]);

  const layouts = {
    "view-users": () => [head(), stats(3), el("sk-card", [toolbar(), userCards(8)])],
    "view-products": () => [head(), stats(4), el("sk-card", [toolbar(), productCards(6)])],
    "view-scan-results": () => [head(), ...scanResults()],
    "view-user-reports": () => [head(), stats(4), el("sk-tabs", repeat(4, () => bar("sk-tab"))), table(6, 6)],
    "view-reviews": () => [head(), stats(4), reviewList(5)],
    "view-logs": () => [head(), el("sk-tabs", repeat(5, () => bar("sk-tab"))), table(5, 9)],
    "view-settings": () => [head(), settings()],
    "dermatologist-management-section": () => [head(), stats(3), el("sk-card", [toolbar(), productCards(6)])],
  };

  window.skinwiseAdminSkeleton = (view) => {
    const make = layouts[view.id];
    if (!make) return null;
    const name = view.id.replace(/^view-/, "");
    return el(`admin-page-skeleton sk-page sk-${name}`, make());
  };
})();
