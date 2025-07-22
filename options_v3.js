// Modern Tab Decay Options Script

class TabDecayOptions {
  constructor() {
    this.storageKeys = {
      enabled: 'dt_enabled',
      decayValue: 'dt_decay_value',
      decayInterval: 'dt_decay_interval',
      archiveEnabled: 'dt_archive_enabled',
      encryptionEnabled: 'dt_encryption_enabled',
      encryptionKey: 'dt_encryption_key'
    };

    this.defaults = {
      enabled: true,
      decayValue: 2,
      decayInterval: 86400, // 1 day in seconds
      archiveEnabled: false,
      encryptionEnabled: false
    };

    this.init();
  }

  async init() {
    await this.setupEventListeners();
    await this.loadSettings();
    this.hideUnavailableFeatures();
  }

  hideUnavailableFeatures() {
    // Hide archive and encryption features as the web service is no longer available
    const archiveSection = document.querySelector('h3:nth-of-type(2)').parentNode.querySelector('section');
    const encryptionSection = document.querySelector('h3:nth-of-type(3)').parentNode.querySelector('section');
    const archiveHeader = document.querySelector('h3:nth-of-type(2)');
    const encryptionHeader = document.querySelector('h3:nth-of-type(3)');

    if (archiveSection) archiveSection.style.display = 'none';
    if (encryptionSection) encryptionSection.style.display = 'none';
    if (archiveHeader) archiveHeader.style.display = 'none';
    if (encryptionHeader) encryptionHeader.style.display = 'none';
  }

  async setupEventListeners() {
    // Save button
    const saveButton = document.getElementById('dt_save_settings');
    if (saveButton) {
      saveButton.addEventListener('click', () => this.saveSettings());
    }

    // Reset button
    const resetButton = document.getElementById('dt_reset_settings');
    if (resetButton) {
      resetButton.addEventListener('click', () => this.resetSettings());
    }

    // Real-time validation for numeric input
    const decayValueInput = document.getElementById('dt_decay_value');
    if (decayValueInput) {
      decayValueInput.addEventListener('input', this.validateDecayValue);
    }
  }

  validateDecayValue(event) {
    const value = event.target.value;
    const numValue = parseFloat(value);

    if (isNaN(numValue) || numValue <= 0) {
      event.target.style.borderColor = '#ff0000';
      event.target.title = 'Please enter a positive number';
    } else {
      event.target.style.borderColor = '';
      event.target.title = '';
    }
  }

  async loadSettings() {
    try {
      const result = await chrome.storage.sync.get(Object.values(this.storageKeys));

      // Load enabled setting
      const enabledCheckbox = document.getElementById('dt_enabled');
      if (enabledCheckbox) {
        enabledCheckbox.checked = result[this.storageKeys.enabled] ?? this.defaults.enabled;
      }

      // Load decay value
      const decayValueInput = document.getElementById('dt_decay_value');
      if (decayValueInput) {
        decayValueInput.value = result[this.storageKeys.decayValue] ?? this.defaults.decayValue;
      }

      // Load decay interval
      const decayIntervalSelect = document.getElementById('dt_decay_interval');
      if (decayIntervalSelect) {
        const intervalValue = result[this.storageKeys.decayInterval] ?? this.defaults.decayInterval;
        decayIntervalSelect.value = intervalValue.toString();
      }

      // Load archive setting (hidden but preserved)
      const archiveCheckbox = document.getElementById('dt_archive_enabled');
      if (archiveCheckbox) {
        archiveCheckbox.checked = result[this.storageKeys.archiveEnabled] ?? this.defaults.archiveEnabled;
      }

      // Load encryption setting (hidden but preserved)
      const encryptionCheckbox = document.getElementById('dt_archive_encryption_enabled');
      if (encryptionCheckbox) {
        encryptionCheckbox.checked = result[this.storageKeys.encryptionEnabled] ?? this.defaults.encryptionEnabled;
      }

    } catch (error) {
      console.error('Error loading settings:', error);
      this.showStatus('Error loading settings', 'error');
    }
  }

  async saveSettings() {
    try {
      // Validate decay value
      const decayValueInput = document.getElementById('dt_decay_value');
      const decayValue = parseFloat(decayValueInput.value);

      if (isNaN(decayValue) || decayValue <= 0) {
        this.showStatus('Please enter a valid positive number for decay time', 'error');
        decayValueInput.focus();
        return;
      }

      // Collect settings
      const settings = {};

      const enabledCheckbox = document.getElementById('dt_enabled');
      if (enabledCheckbox) {
        settings[this.storageKeys.enabled] = enabledCheckbox.checked;
      }

      settings[this.storageKeys.decayValue] = decayValue;

      const decayIntervalSelect = document.getElementById('dt_decay_interval');
      if (decayIntervalSelect) {
        settings[this.storageKeys.decayInterval] = parseInt(decayIntervalSelect.value);
      }

      const archiveCheckbox = document.getElementById('dt_archive_enabled');
      if (archiveCheckbox) {
        settings[this.storageKeys.archiveEnabled] = archiveCheckbox.checked;
      }

      const encryptionCheckbox = document.getElementById('dt_archive_encryption_enabled');
      if (encryptionCheckbox) {
        settings[this.storageKeys.encryptionEnabled] = encryptionCheckbox.checked;
      }

      // Save to storage
      await chrome.storage.sync.set(settings);

      this.showStatus('Settings saved successfully!', 'success');

    } catch (error) {
      console.error('Error saving settings:', error);
      this.showStatus('Error saving settings', 'error');
    }
  }

  async resetSettings() {
    if (!confirm('Are you sure you want to reset all settings to defaults?')) {
      return;
    }

    try {
      // Clear all settings
      await chrome.storage.sync.clear();

      // Reload the form with defaults
      await this.loadSettings();

      this.showStatus('Settings reset to defaults', 'success');

    } catch (error) {
      console.error('Error resetting settings:', error);
      this.showStatus('Error resetting settings', 'error');
    }
  }

  showStatus(message, type = 'info') {
    const statusElement = document.getElementById('dt_save_status');
    if (statusElement) {
      statusElement.textContent = message;
      statusElement.className = `status ${type}`;

      // Clear status after 3 seconds
      setTimeout(() => {
        statusElement.textContent = '';
        statusElement.className = '';
      }, 3000);
    }
  }

  getTimeString(value, interval) {
    const totalSeconds = value * interval;

    if (totalSeconds < 60) {
      return `${totalSeconds} second${totalSeconds !== 1 ? 's' : ''}`;
    } else if (totalSeconds < 3600) {
      const minutes = Math.floor(totalSeconds / 60);
      return `${minutes} minute${minutes !== 1 ? 's' : ''}`;
    } else if (totalSeconds < 86400) {
      const hours = Math.floor(totalSeconds / 3600);
      return `${hours} hour${hours !== 1 ? 's' : ''}`;
    } else if (totalSeconds < 604800) {
      const days = Math.floor(totalSeconds / 86400);
      return `${days} day${days !== 1 ? 's' : ''}`;
    } else {
      const weeks = Math.floor(totalSeconds / 604800);
      return `${weeks} week${weeks !== 1 ? 's' : ''}`;
    }
  }
}

// Initialize options when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  new TabDecayOptions();
});