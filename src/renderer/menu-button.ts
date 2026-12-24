// ボタンを押すと下に開くメニュー（popover）。開く・外を押す・Esc で閉じるのはブラウザーに任せ、ここでは矢印での移動と、選んだあとに閉じることを足す。

export function setupMenu(button: HTMLElement, menu: HTMLElement): void {
  const items = () => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  menu.addEventListener("toggle", (e) => {
    const open = (e as ToggleEvent).newState === "open";
    button.setAttribute("aria-expanded", String(open));
    if (open) items()[0]?.focus();
  });
  menu.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest('[role="menuitem"]')) menu.hidePopover();
  });
  menu.addEventListener("keydown", (e) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : undefined;
    if (e.key === "Tab") menu.hidePopover();
    if (to === undefined) return;
    e.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  // 閉じているときに下の矢印で開く。
  button.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    menu.showPopover({ source: button });
  });
}
