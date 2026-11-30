/** Release native presentation through the desktop transport, when available. */
export async function deactivateWebsiteWindow(nodeId: string): Promise<void> {
  await window.opencoveApi?.websiteWindow?.deactivate?.({ nodeId })
}
