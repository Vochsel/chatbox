// Copy buttons, tabs, and this server's own address in the examples.
// The pages read fine without any of it.

// "your-chatbox.workers.dev" in the docs is whichever server you're reading them on.
if (!/^(localhost|127\.|\[)/.test(location.hostname)) {
  const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.data.includes("your-chatbox.workers.dev")) {
      node.data = node.data.replaceAll("your-chatbox.workers.dev", location.host);
    }
  }
}

for (const figure of document.querySelectorAll(".prose figure.code")) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.textContent = "Copy";
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(figure.querySelector("code").innerText);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Press ⌘C";
      getSelection().selectAllChildren(figure.querySelector("code"));
    }
    setTimeout(() => (button.textContent = "Copy"), 1600);
  });
  figure.append(button);
}

const tabs = [...document.querySelectorAll('[role="tab"]')];
function select(tab, focus) {
  for (const other of tabs) {
    const on = other === tab;
    other.setAttribute("aria-selected", String(on));
    other.tabIndex = on ? 0 : -1;
    document.getElementById(other.getAttribute("aria-controls")).classList.toggle("on", on);
  }
  if (focus) tab.focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => select(tab));
  tab.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    select(tabs[(index + step + tabs.length) % tabs.length], true);
  });
});

// The docs menu is open beside the page on wide screens, and folded above it on phones.
const menu = document.querySelector(".docs-nav details");
if (menu) {
  const wide = matchMedia("(min-width: 900px)");
  const sync = () => (menu.open = wide.matches);
  sync();
  wide.addEventListener("change", sync);
}
