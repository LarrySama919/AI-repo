(() => {
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const root = document.documentElement;

  if (root.classList.contains("landing-intro-pending")) {
    const intro = document.querySelector("#landing-intro");
    const mark = document.querySelector("#landing-intro-mark");
    const logo = document.querySelector("#landing-intro-logo");
    const headerLogo = document.querySelector(".site-header .skinwise-wordmark");
    const skipButton = document.querySelector("#landing-intro-skip");
    const animatedLogoUrl = new URL("../assets/skinwise-logo.gif?v=4", document.baseURI).href;
    const logoLoopDuration = 5200;
    const handoffLeadTime = 420;
    let logoAnimation = null;
    let loopTimeout = 0;
    let handoffTimeout = 0;
    let logoPlaybackStartedAt = 0;
    let isLanding = false;
    let isFinished = false;

    const finishIntro = () => {
      if (isFinished) return;
      isFinished = true;
      window.clearTimeout(loopTimeout);
      window.clearTimeout(handoffTimeout);
      root.classList.add("landing-page-revealing");
      root.classList.remove("landing-intro-handoff");
      root.classList.remove("landing-intro-pending");
      intro?.classList.add("is-landed");
      if (intro) {
        const removeIntro = (event) => {
          if (event.target !== intro || event.animationName !== "landing-intro-exit") return;
          intro.removeEventListener("animationend", removeIntro);
          intro.remove();
        };
        intro.addEventListener("animationend", removeIntro);
      }
    };

    const beginHandoff = () => {
      if (isFinished) return;
      root.classList.add("landing-intro-handoff");
      root.classList.add("landing-page-revealing");
      intro?.classList.add("is-handoff");
    };

    const landLogo = (duration = 1320) => {
      if (isLanding || isFinished) return;
      isLanding = true;
      window.clearTimeout(loopTimeout);

      if (!mark || !logo || !headerLogo || typeof mark.animate !== "function") {
        finishIntro();
        return;
      }

      const start = mark.getBoundingClientRect();
      if (logoAnimation) {
        logoAnimation.onfinish = null;
        logoAnimation.cancel();
        logoAnimation = null;
      }
      mark.style.left = `${start.left}px`;
      mark.style.top = `${start.top}px`;
      mark.style.width = `${start.width}px`;
      mark.style.height = `${start.height}px`;
      mark.style.transform = "none";

      const target = headerLogo.getBoundingClientRect();
      const arc = Math.min(110, window.innerHeight * 0.14);
      const midpoint = 0.62;
      logoAnimation = mark.animate(
        [
          {
            left: `${start.left}px`,
            top: `${start.top}px`,
            width: `${start.width}px`,
            height: `${start.height}px`,
            transform: "rotate(0deg)",
            offset: 0,
          },
          {
            left: `${start.left + (target.left - start.left) * midpoint}px`,
            top: `${start.top + (target.top - start.top) * midpoint - arc}px`,
            width: `${start.width + (target.width - start.width) * midpoint}px`,
            height: `${start.height + (target.height - start.height) * midpoint}px`,
            transform: "rotate(-7deg)",
            offset: midpoint,
          },
          {
            left: `${target.left}px`,
            top: `${target.top}px`,
            width: `${target.width}px`,
            height: `${target.height}px`,
            transform: "rotate(0deg)",
            offset: 1,
          },
        ],
        { duration, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" }
      );
      handoffTimeout = window.setTimeout(
        beginHandoff,
        Math.max(0, duration - handoffLeadTime)
      );
      logoAnimation.onfinish = () => {
        mark.style.left = `${target.left}px`;
        mark.style.top = `${target.top}px`;
        mark.style.width = `${target.width}px`;
        mark.style.height = `${target.height}px`;
        mark.style.transform = "none";
        logoAnimation.cancel();
        logoAnimation = null;
        logo.classList.add("skinwise-wordmark");
        logo.removeAttribute("id");
        headerLogo.replaceWith(logo);
        mark.remove();
        finishIntro();
      };
    };

    if (intro && mark && logo && headerLogo) {
      logoPlaybackStartedAt = performance.now();
      logo.src = animatedLogoUrl;
      logo.onload = () => { logoPlaybackStartedAt = performance.now(); };
      logo.onerror = () => finishIntro();
      skipButton?.addEventListener("click", () => landLogo(680), { once: true });

      logo.decode().then(() => {
        if (isLanding || isFinished) return;
        if (typeof mark.animate !== "function") {
          finishIntro();
          return;
        }
        logoAnimation = mark.animate(
          [
            { transform: "translate(-50%, -50%) scale(.72) rotate(-8deg)", opacity: 0 },
            { transform: "translate(-50%, -50%) scale(1.035) rotate(2deg)", opacity: 1, offset: .78 },
            { transform: "translate(-50%, -50%) scale(1) rotate(0deg)", opacity: 1 },
          ],
          { duration: 920, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" }
        );
        logoAnimation.onfinish = () => {
          if (!isLanding && !isFinished) {
            const remainingLoopTime = Math.max(0, logoLoopDuration - (performance.now() - logoPlaybackStartedAt));
            loopTimeout = window.setTimeout(() => landLogo(), remainingLoopTime);
          }
        };
      }).catch((error) => {
        console.error("Could not load the landing logo animation.", error);
        finishIntro();
      });
    } else {
      finishIntro();
    }
  }

  const scrollOrbit = document.querySelector(".scroll-orbit");
  if (scrollOrbit) {
    const scrollPercent = scrollOrbit.querySelector(".scroll-orbit-percent");
    const scrollArrow = scrollOrbit.querySelector(".scroll-orbit-arrow");
    const scrollLabel = scrollOrbit.querySelector(".scroll-orbit-label");
    const scrollHint = scrollOrbit.querySelector(".scroll-orbit-hint");
    const scrollStops = [...scrollOrbit.querySelectorAll(".scroll-orbit-stop")];
    let progressFrame = 0;

    const updateScrollOrbit = () => {
      progressFrame = 0;
      const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
      const progress = scrollableHeight > 0
        ? Math.min(1, Math.max(0, window.scrollY / scrollableHeight))
        : 0;
      const isAtBottom = progress >= 0.995;

      scrollOrbit.style.setProperty("--scroll-progress", `${progress * 100}%`);
      scrollOrbit.style.setProperty("--leaf-angle", `${-28 + progress * 23}deg`);
      scrollOrbit.classList.toggle("is-at-bottom", isAtBottom);
      scrollOrbit.setAttribute("aria-label", isAtBottom ? "Back to top" : "Scroll down");
      if (scrollPercent) scrollPercent.textContent = String(Math.round(progress * 100)).padStart(2, "0");
      if (scrollArrow) scrollArrow.textContent = isAtBottom ? "↑" : "↓";
      if (scrollLabel) scrollLabel.textContent = isAtBottom ? "RETURN" : "SCROLL";
      if (scrollHint) scrollHint.textContent = isAtBottom ? "BACK TO TOP" : "EXPLORE";
      scrollStops.forEach((stop) => {
        stop.classList.toggle("is-passed", progress * 100 >= Number(stop.dataset.progress));
      });
    };

    const scheduleScrollOrbitUpdate = () => {
      if (progressFrame) return;
      progressFrame = window.requestAnimationFrame(updateScrollOrbit);
    };

    scrollOrbit.addEventListener("click", () => {
      const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
      const isAtBottom = window.scrollY >= scrollableHeight - 2;
      window.scrollTo({
        top: isAtBottom ? 0 : Math.min(window.scrollY + window.innerHeight * 0.78, scrollableHeight),
        behavior: motionQuery.matches ? "auto" : "smooth",
      });
    });
    window.addEventListener("scroll", scheduleScrollOrbitUpdate, { passive: true });
    window.addEventListener("resize", scheduleScrollOrbitUpdate);
    updateScrollOrbit();
  }

  if (motionQuery.matches) return;

  root.classList.add("motion-ready");

  const splitWords = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.trim()) textNodes.push(walker.currentNode);
    }
    textNodes.forEach((node) => {
      const fragment = document.createDocumentFragment();
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          fragment.appendChild(document.createTextNode(" "));
          return;
        }
        const word = document.createElement("span");
        word.className = "word";
        const inner = document.createElement("span");
        inner.className = "word-in";
        inner.textContent = part;
        word.appendChild(inner);
        fragment.appendChild(word);
      });
      node.replaceWith(fragment);
    });
  };

  const headings = [
    ...document.querySelectorAll(
      ".hero h1, .section-heading h2, .shop-heading h2, .insights-copy h2, .closing-cta h2"
    )
  ];
  headings.forEach((heading) => {
    splitWords(heading);
    heading.dataset.reveal = "words";
    [...heading.querySelectorAll(".word-in")].forEach((word, index) => {
      word.style.setProperty("--d", `${Math.min(index * 0.045, 0.6)}s`);
    });
  });

  const heroEls = [
    ...document.querySelectorAll(
      ".hero-copy .eyebrow, .hero-copy .hero-lede, .hero-copy .hero-actions, .hero-copy .hero-note"
    )
  ];
  heroEls.forEach((el) => el.setAttribute("data-reveal", ""));

  const revealEls = [
    ...document.querySelectorAll(
      ".proof-item, .scan-choice, .section-heading > *, .steps-grid .step-card, .insights-copy > *, .result-card, .shop-heading > *, .product-row .product-card, .shop-footnote, .closing-cta > *, .site-footer > *"
    )
  ].filter((el) => el.dataset.reveal !== "words");

  revealEls.forEach((el) => {
    el.setAttribute("data-reveal", "");
    const siblings = [...el.parentElement.children].filter((child) => revealEls.includes(child));
    el.style.setProperty("--d", `${Math.min(siblings.indexOf(el) * 0.06, 0.36)}s`);
  });

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        observer.unobserve(entry.target);
      });
    },
    { threshold: 0.16, rootMargin: "0px 0px -8% 0px" }
  );
  [...revealEls, ...headings].forEach((el) => observer.observe(el));

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      heroEls.forEach((el, index) => {
        el.style.setProperty("--d", `${0.12 + index * 0.09}s`);
        el.classList.add("is-in");
      });
      const heroHeading = document.querySelector(".hero h1");
      heroHeading?.classList.add("is-in");
    });
  });

  const bars = [...document.querySelectorAll(".result-lines b")];
  if (bars.length) {
    const targets = bars.map((bar) => bar.style.width || "0%");
    bars.forEach((bar) => {
      bar.style.width = "0%";
    });
    const testCard = document.querySelector(".result-card");
    if (testCard) {
      new IntersectionObserver(
        (entries, obs) => {
          if (!entries[0].isIntersecting) return;
          bars.forEach((bar, index) => {
            window.setTimeout(() => {
              bar.style.width = targets[index];
            }, 180 + index * 150);
          });
          obs.disconnect();
        },
        { threshold: 0.35 }
      ).observe(testCard);
    }
  }

  if (window.matchMedia("(pointer: fine)").matches) {
    document.querySelectorAll(".product-visual").forEach((visual) => {
      visual.addEventListener("pointermove", (event) => {
        const rect = visual.getBoundingClientRect();
        const rx = ((event.clientY - rect.top) / rect.height - 0.5) * -7;
        const ry = ((event.clientX - rect.left) / rect.width - 0.5) * 9;
        visual.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) scale(1.02)`;
      });
      visual.addEventListener("pointerleave", () => {
        visual.style.transform = "";
      });
    });
  }

  const header = document.querySelector(".site-header");
  if (header) {
    const onScroll = () => header.classList.toggle("is-stuck", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }
})();
