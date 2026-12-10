chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id === undefined) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
  } catch (error) {
    // Chrome does not allow injection into protected pages such as chrome://.
    console.warn('SnowTab could not display its message on this page.', error);
  }
});
