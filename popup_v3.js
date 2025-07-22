// Modern Tab Decay Popup Script

class TabDecayPopup {
  constructor() {
    this.init();
  }

  async init() {
    await this.setupEventListeners();
    await this.updateUI();
  }

  async setupEventListeners() {
    // Options link
    const optionsLink = document.getElementById('dt_options_link');
    if (optionsLink) {
      optionsLink.addEventListener('click', this.showOptions);
    }

    // Archive current page link
    const archiveLink = document.getElementById('dt_archive_page_now_link');
    if (archiveLink) {
      archiveLink.addEventListener('click', this.archiveCurrentPage);
    }

    // View archives links (disabled for now as the service is no longer available)
    const viewArchiveLink = document.getElementById('dt_view_archives');
    const viewEncArchiveLink = document.getElementById('dt_view_encrypted_archives');

    if (viewArchiveLink) {
      viewArchiveLink.style.display = 'none';
    }
    if (viewEncArchiveLink) {
      viewEncArchiveLink.style.display = 'none';
    }
  }

  async updateUI() {
    try {
      // Get current tab to check if archiving is available
      const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const archiveLink = document.getElementById('dt_archive_page_now_link');

      if (archiveLink && currentTab) {
        if (this.isUrlAllowed(currentTab.url)) {
          archiveLink.style.display = '';
          archiveLink.textContent = 'Bookmark This Page';
        } else {
          archiveLink.style.display = 'none';
        }
      }
    } catch (error) {
      console.error('Error updating popup UI:', error);
    }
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

  async showOptions() {
    try {
      await chrome.tabs.create({ url: 'options.html' });
      window.close();
    } catch (error) {
      console.error('Error opening options:', error);
    }
  }

  async archiveCurrentPage() {
    try {
      const response = await chrome.runtime.sendMessage({ action: 'saveCurrentTab' });

      if (response.success) {
        // Show success feedback
        const archiveLink = document.getElementById('dt_archive_page_now_link');
        const originalText = archiveLink.textContent;
        archiveLink.textContent = 'Bookmarked!';
        archiveLink.style.color = '#4CAF50';

        setTimeout(() => {
          window.close();
        }, 1000);
      } else {
        console.error('Error archiving page:', response.error);
        alert('Error bookmarking page. Please try again.');
      }
    } catch (error) {
      console.error('Error sending archive message:', error);
      alert('Error bookmarking page. Please try again.');
    }
  }
}

// Initialize popup when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new TabDecayPopup();
});