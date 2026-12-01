// Progressive enhancement only: every page reads fully without this script.

document.documentElement.classList.remove("no-js");

const header = document.querySelector(".site-header");
let lastY = window.scrollY;
const onScroll = () => {
  const y = window.scrollY;
  header?.toggleAttribute("data-scrolled", y > 8);
  // Hide the header while reading down the page; bring it back as soon as the reader scrolls up.
  if (Math.abs(y - lastY) > 6) {
    header?.toggleAttribute("data-hidden", y > lastY && y > 240);
    lastY = y;
  }
};
window.addEventListener("scroll", onScroll, { passive: true });
header?.addEventListener("focusin", () => header.removeAttribute("data-hidden"));
onScroll();

// Copy buttons for the install command and code blocks.
function addCopy(button, text) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text());
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select and copy";
    }
    setTimeout(() => (button.textContent = "Copy"), 1600);
  });
}

for (const button of document.querySelectorAll("[data-copy-target]")) {
  const target = document.getElementById(button.dataset.copyTarget);
  addCopy(button, () => target.textContent.trim());
}

for (const pre of document.querySelectorAll(".prose pre")) {
  pre.dataset.copy = "";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.textContent = "Copy";
  pre.append(button);
  addCopy(button, () =>
    [...pre.querySelector("code").childNodes]
      .filter((node) => !(node instanceof Element && node.classList.contains("c")))
      .map((node) => node.textContent)
      .join("")
      .replace(/[ \t]+$/gm, "")
      .trim(),
  );
}

// The session on the home page: switch scenarios and reveal each step in turn.
const session = document.querySelector(".session");
if (session) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tabs = [...session.querySelectorAll('[role="tab"]')];
  const panels = [...session.querySelectorAll('[role="tabpanel"]')];
  let timers = [];

  const play = (panel) => {
    timers.forEach(clearTimeout);
    timers = [];
    const steps = [...panel.querySelectorAll("[data-step]")];
    steps.forEach((step) => step.classList.toggle("shown", reduced));
    if (reduced) {
      return;
    }
    steps.forEach((step) => {
      timers.push(setTimeout(() => step.classList.add("shown"), 250 + Number(step.dataset.step) * 520));
    });
  };

  const select = (tab) => {
    for (const other of tabs) {
      other.setAttribute("aria-selected", String(other === tab));
      other.tabIndex = other === tab ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== tab.getAttribute("aria-controls");
      if (!panel.hidden) {
        play(panel);
      }
    }
  };

  // Without this script every scenario stays visible; with it, show one at a time.
  panels.forEach((panel, index) => (panel.hidden = index !== 0));

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (event) => {
      const targets = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 };
      if (event.key in targets) {
        event.preventDefault();
        const next = tabs[(targets[event.key] + tabs.length) % tabs.length];
        next.focus();
        select(next);
      }
    });
  });

  for (const button of session.querySelectorAll(".pane-switch button")) {
    button.addEventListener("click", () => {
      session.dataset.pane = button.dataset.show;
      for (const other of session.querySelectorAll(".pane-switch button")) {
        other.setAttribute("aria-pressed", String(other === button));
      }
      const open = panels.find((panel) => !panel.hidden);
      if (open) {
        play(open);
      }
    });
  }

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        select(tabs[0]);
        observer.disconnect();
      }
    },
    { threshold: 0.3 },
  );
  observer.observe(session);
}

// On narrow screens the docs navigation is one scrolling row of pills: start it at the current page, and
// fade whichever edge has more pills behind it.
const docsNav = document.querySelector(".docs-nav");
if (docsNav) {
  const current = docsNav.querySelector('[aria-current="page"]');
  const edges = () => {
    const max = docsNav.scrollWidth - docsNav.clientWidth;
    docsNav.toggleAttribute("data-more-start", docsNav.scrollLeft > 4);
    docsNav.toggleAttribute("data-more-end", docsNav.scrollLeft < max - 4);
  };
  if (current && docsNav.scrollWidth > docsNav.clientWidth) {
    const left = current.offsetLeft - (docsNav.clientWidth - current.offsetWidth) / 2;
    docsNav.scrollLeft = Math.max(0, left - docsNav.offsetLeft);
  }
  docsNav.addEventListener("scroll", edges, { passive: true });
  window.addEventListener("resize", edges, { passive: true });
  edges();
}
