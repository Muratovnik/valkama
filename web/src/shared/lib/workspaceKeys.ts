/**
 * One visible workspace pane owns page shortcuts. Focus chooses it while inside
 * a pane; the workspace's last active pane keeps them when focus moves to its chrome.
 */
export function ownsWorkspaceKeys(element: HTMLElement): boolean {
  if (element.closest('[inert], [hidden]')) return false
  const panel = element.closest<HTMLElement>('[data-workspace-panel]')
  if (!panel) return true
  const focused = document.activeElement?.closest('[data-workspace-panel]')
  return focused ? focused === panel : panel.dataset.workspaceActive === 'true'
}
