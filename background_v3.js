// Modern Tab Decay Background Service Worker
class TabDecayManager {
  constructor() {
    this.storageKeys = {
      tabs: 'dt_tabs',
      enabled: 'dt_enabled',
      decayValue: 'dt_decay_value',
      decayInterval: 'dt_decay_interval',
      archiveEnabled: 'dt_archive_enabled',
      userId: 'dt_uid',
      archivedTabs: 'dt_archived_tabs',
      encryptionKey: 'dt_encryption_key',
      encryptionEnabled: 'dt_encryption_enabled'
    };

    this.decayCheckInterval = 5000; // 5 seconds
    this.bookmarkFolderTitle = 'Decayed Tabs';
    this.bookmarkFolder = null;
    this.alarmName = 'tabDecayCheck';

    // Default settings
    this.defaults = {
      enabled: true,
      decayValue: 2,
      decayInterval: 86400, // seconds (1 day)
      archiveEnabled: false,
      encryptionEnabled: false
    };

    this.init();
  }

  async init() {
    // Set up alarm for periodic checking
    chrome.alarms.create(this.alarmName, {
      delayInMinutes: 1,
      periodInMinutes: 1
    });

    // Initialize bookmark folder
    await this.initBookmarkFolder();

    // Load settings
    await this.loadSettings();
  }

  async loadSettings() {
    const result = await chrome.storage.sync.get(Object.values(this.storageKeys));

    this.enabled = result[this.storageKeys.enabled] ?? this.defaults.enabled;
    this.decayValue = result[this.storageKeys.decayValue] ?? this.defaults.decayValue;
    this.decayInterval = result[this.storageKeys.decayInterval] ?? this.defaults.decayInterval;
    this.archiveEnabled = result[this.storageKeys.archiveEnabled] ?? this.defaults.archiveEnabled;
    this.encryptionEnabled = result[this.storageKeys.encryptionEnabled] ?? this.defaults.encryptionEnabled;

    this.maxLifetime = this.decayValue * this.decayInterval * 1000; // milliseconds
  }

  async initBookmarkFolder() {
    try {
      const bookmarks = await chrome.bookmarks.search({ title: this.bookmarkFolderTitle });

      if (bookmarks.length === 0) {
        // Create the main folder
        const otherBookmarks = await chrome.bookmarks.getTree();
        let otherBookmarksNode = null;

        // Find "Other Bookmarks" folder
        const findOtherBookmarks = (nodes) => {
          for (const node of nodes) {
            if (node.title === 'Other Bookmarks' || node.id === '2') {
              return node;
            }
            if (node.children) {
              const found = findOtherBookmarks(node.children);
              if (found) return found;
            }
          }
          return null;
        };

        otherBookmarksNode = findOtherBookmarks(otherBookmarks);
        const parentId = otherBookmarksNode ? otherBookmarksNode.id : '1';

        this.bookmarkFolder = await chrome.bookmarks.create({
          parentId: parentId,
          title: this.bookmarkFolderTitle
        });
      } else {
        this.bookmarkFolder = bookmarks[0];
      }
    } catch (error) {
      console.error('Error initializing bookmark folder:', error);
    }
  }

  async getTabList() {
    const result = await chrome.storage.local.get(this.storageKeys.tabs);
    return result[this.storageKeys.tabs] || {};
  }

  async storeTabList(tabList) {
    await chrome.storage.local.set({
      [this.storageKeys.tabs]: tabList
    });
  }

  async updateTab(tab) {
    if (!this.enabled || !this.isTabAllowedToDecay(tab)) {
      return;
    }

    const tabList = await this.getTabList();
    const decayingTab = this.createDecayingTab(tab);
    tabList[tab.id] = decayingTab;
    await this.storeTabList(tabList);
  }

  createDecayingTab(tab) {
    return {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      favIconUrl: tab.favIconUrl,
      timestamp: Date.now(),
      windowId: tab.windowId
    };
  }

  isTabAllowedToDecay(tab) {
    if (!tab || tab.pinned || tab.incognito || !tab.url || tab.url === '') {
      return false;
    }

    return this.isUrlAllowed(tab.url);
  }

  isUrlAllowed(url) {
    const ignoredPrefixes = [
      'chrome-devtools://',
      'chrome-extension://',
      'chrome://',
      'about:',
      'moz-extension://',
      'edge://',
      'opera://',
      'brave://',
      'vivaldi://'
    ];

    return !ignoredPrefixes.some(prefix => url.startsWith(prefix));
  }

  async checkForDecay() {
    if (!this.enabled) return;

    try {
      const activeTabs = await chrome.tabs.query({ active: true });
      const activeTabIds = new Set(activeTabs.map(tab => tab.id));

      const tabList = await this.getTabList();
      const now = Date.now();
      const tabsToRemove = [];

      for (const [tabId, decayingTab] of Object.entries(tabList)) {
        const id = parseInt(tabId);

        // Skip active tabs
        if (activeTabIds.has(id)) {
          continue;
        }

        // Check if tab still exists
        try {
          await chrome.tabs.get(id);
        } catch (error) {
          // Tab no longer exists, remove from list
          tabsToRemove.push(tabId);
          continue;
        }

        // Check if tab should be decayed
        if ((now - decayingTab.timestamp) >= this.maxLifetime) {
          await this.decayTab(decayingTab);
          tabsToRemove.push(tabId);
        }
      }

      // Remove decayed tabs from list
      if (tabsToRemove.length > 0) {
        for (const tabId of tabsToRemove) {
          delete tabList[tabId];
        }
        await this.storeTabList(tabList);
      }
    } catch (error) {
      console.error('Error during decay check:', error);
    }
  }

  async decayTab(decayingTab) {
    try {
      await this.saveTab(decayingTab);
      await this.closeTab(decayingTab.id);
      console.log('Decayed tab:', decayingTab.title);
    } catch (error) {
      console.error('Error decaying tab:', error);
    }
  }

  async saveTab(tab) {
    await this.createBookmark(tab);
    // Archive functionality would go here if needed
  }

  async createBookmark(tab) {
    if (!this.bookmarkFolder) {
      await this.initBookmarkFolder();
    }

    // Create date folder
    const date = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    let dateFolder;

    try {
      const existingFolders = await chrome.bookmarks.getChildren(this.bookmarkFolder.id);
      const existingDateFolder = existingFolders.find(folder => folder.title === date);

      if (existingDateFolder) {
        dateFolder = existingDateFolder;
      } else {
        dateFolder = await chrome.bookmarks.create({
          parentId: this.bookmarkFolder.id,
          title: date
        });
      }

      // Create bookmark
      await chrome.bookmarks.create({
        parentId: dateFolder.id,
        title: tab.title || tab.url,
        url: tab.url
      });
    } catch (error) {
      console.error('Error creating bookmark:', error);
    }
  }

  async closeTab(tabId) {
    try {
      await chrome.tabs.remove(tabId);
    } catch (error) {
      console.error('Error closing tab:', error);
    }
  }

  async saveCurrentTab() {
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (activeTab && this.isUrlAllowed(activeTab.url)) {
        const decayingTab = this.createDecayingTab(activeTab);
        await this.saveTab(decayingTab);
      }
    } catch (error) {
      console.error('Error saving current tab:', error);
    }
  }
}

// Initialize the manager
const tabDecayManager = new TabDecayManager();

// Event listeners
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    await tabDecayManager.updateTab(tab);
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    await tabDecayManager.updateTab(tab);
  } catch (error) {
    console.error('Error handling tab activation:', error);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === tabDecayManager.alarmName) {
    await tabDecayManager.checkForDecay();
  }
});

// Handle storage changes to reload settings
chrome.storage.onChanged.addListener(async (changes, namespace) => {
  if (namespace === 'sync') {
    await tabDecayManager.loadSettings();
  }
});

// Message handling for popup and content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'saveCurrentTab') {
    tabDecayManager.saveCurrentTab().then(() => {
      sendResponse({ success: true });
    }).catch(error => {
      sendResponse({ success: false, error: error.message });
    });
    return true; // Will respond asynchronously
  }

  if (request.action === 'getSettings') {
    sendResponse({
      enabled: tabDecayManager.enabled,
      decayValue: tabDecayManager.decayValue,
      decayInterval: tabDecayManager.decayInterval,
      archiveEnabled: tabDecayManager.archiveEnabled,
      encryptionEnabled: tabDecayManager.encryptionEnabled
    });
  }

  if (request.action === 'tabActivity' && sender.tab) {
    // Update tab activity from content script
    tabDecayManager.updateTabActivity(sender.tab.id, request.timestamp).catch(error => {
      console.error('Error updating tab activity:', error);
    });
  }
});

// Add the updateTabActivity method to TabDecayManager
TabDecayManager.prototype.updateTabActivity = async function(tabId, timestamp) {
  if (!this.enabled) return;

  try {
    const tab = await chrome.tabs.get(tabId);
    if (this.isTabAllowedToDecay(tab)) {
      const tabList = await this.getTabList();
      if (tabList[tabId]) {
        tabList[tabId].timestamp = timestamp;
        await this.storeTabList(tabList);
      }
    }
  } catch (error) {
    // Tab might not exist anymore, ignore
  }
};