// Modern Tab Decay Content Script
// This script runs on all web pages to detect user activity

class TabDecayContentScript {
  constructor() {
    this.lastActivity = Date.now();
    this.activityEvents = [
      'mousedown',
      'mousemove',
      'keydown',
      'scroll',
      'touchstart',
      'click',
      'focus'
    ];

    this.init();
  }

  init() {
    this.setupActivityListeners();
    this.reportInitialActivity();
  }

  setupActivityListeners() {
    // Listen for user activity events
    this.activityEvents.forEach(event => {
      document.addEventListener(event, () => {
        this.updateActivity();
      }, { passive: true });
    });

    // Listen for visibility changes
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        this.updateActivity();
      }
    });

    // Listen for page focus
    window.addEventListener('focus', () => {
      this.updateActivity();
    });
  }

  updateActivity() {
    const now = Date.now();

    // Throttle activity updates to avoid excessive messaging
    if (now - this.lastActivity > 1000) { // Only update once per second
      this.lastActivity = now;
      this.reportActivity();
    }
  }

  reportActivity() {
    // Send activity update to background script
    try {
      chrome.runtime.sendMessage({
        action: 'tabActivity',
        timestamp: this.lastActivity,
        url: window.location.href,
        title: document.title
      }).catch(error => {
        // Ignore errors when extension context is invalidated
        if (!error.message.includes('Extension context invalidated')) {
          console.error('Tab Decay: Error reporting activity:', error);
        }
      });
    } catch (error) {
      // Ignore errors in older browsers or when extension is being updated
    }
  }

  reportInitialActivity() {
    // Report that the page has loaded
    this.reportActivity();
  }
}

// Initialize the content script
// Use a try-catch to handle cases where the extension context might be invalidated
try {
  if (typeof chrome !== 'undefined' && chrome.runtime) {
    new TabDecayContentScript();
  }
} catch (error) {
  // Silently fail if extension context is not available
}