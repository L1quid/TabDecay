# Tab Decay - Modern WebExtension

A modern, cross-browser extension that automatically bookmarks and closes unused tabs to help keep your browser organized and performant.

## Features

- **Automatic Tab Management**: Automatically closes tabs that haven't been used for a specified period
- **Smart Bookmarking**: Creates organized bookmark folders by date (e.g., "Decayed Tabs → 2024-01-15")
- **Intelligent Protection**: Never closes pinned tabs, active tabs, or browser system pages
- **Cross-Browser Compatible**: Works with Chrome, Firefox, Edge, and other modern browsers
- **Privacy Focused**: All data stored locally, no external services required
- **Lightweight**: Modern service worker architecture for minimal resource usage

## Installation

### From Source (Development)

1. Clone this repository
2. Open your browser's extension management page:
   - **Chrome**: `chrome://extensions/`
   - **Firefox**: `about:addons`
   - **Edge**: `edge://extensions/`
3. Enable "Developer mode" (Chrome/Edge) or use "Load Temporary Add-on" (Firefox)
4. Click "Load unpacked" and select the extension directory
5. Use the modern files:
   - `manifest_v3.json` as your manifest
   - `background_v3.js` as the background script
   - `popup_v3.html` and `popup_v3.js` for the popup
   - `options_v3.html` and `options_v3.js` for the options page
   - `content_v3.js` for the content script

## Configuration

Click the Tab Decay icon in your browser toolbar to access the popup, then click "Show Options" to configure:

- **Enable/Disable**: Toggle Tab Decay on or off
- **Decay Time**: Set how long tabs remain open before being closed (default: 2 days)
- **Time Unit**: Choose between seconds, minutes, hours, days, or weeks

## How It Works

1. **Tab Monitoring**: The extension tracks when you last interacted with each tab
2. **Activity Detection**: Content scripts detect user activity (clicks, scrolls, typing, etc.)
3. **Periodic Checks**: Every minute, the extension checks for tabs that have exceeded the decay time
4. **Smart Closure**: Before closing a tab, it creates a bookmark in a dated folder
5. **Organization**: Bookmarks are organized in "Other Bookmarks → Decayed Tabs → YYYY-MM-DD"

## Technical Details

This is a complete rewrite of the original Tab Decay extension, modernized for current browser standards:

### Modern Technologies Used

- **Manifest V3**: Latest extension manifest format
- **Service Workers**: Replaces persistent background pages for better performance
- **Chrome Storage API**: Synced settings across browser instances
- **Promises/Async-Await**: Modern JavaScript patterns
- **Chrome Alarms API**: Efficient periodic task scheduling
- **Cross-Browser APIs**: Uses standard WebExtension APIs

### Key Improvements

- **Performance**: Service worker architecture reduces memory usage
- **Reliability**: Better error handling and edge case management
- **Security**: Follows modern security best practices
- **Maintainability**: Clean, well-documented code structure
- **Compatibility**: Works across all modern browsers

## Privacy

- All data is stored locally in your browser using the Chrome Storage API
- No data is sent to external servers
- The original web service archival features have been removed
- Your browsing data never leaves your device

## Migration from Original

If you're upgrading from the original Tab Decay extension:

1. Your existing bookmarks will remain unchanged
2. You may need to reconfigure your settings in the new options page
3. The archival and encryption features have been removed (they relied on an external service that's no longer available)
4. The core functionality (bookmarking and closing unused tabs) remains the same

## Development

### Project Structure

```
TabDecay/
├── manifest_v3.json          # Modern manifest file
├── background_v3.js          # Service worker background script
├── popup_v3.html            # Modern popup interface
├── popup_v3.js              # Modern popup logic
├── options_v3.html          # Modern options page
├── options_v3.js            # Modern options logic
├── content_v3.js            # Modern content script
├── chrome-bootstrap.css      # Styling (unchanged)
├── icon19.png               # Extension icons
├── icon38.png
└── README_v3.md             # This file
```

### Building

No build process is required. The extension uses modern JavaScript that runs natively in current browsers.

### Testing

Test the extension by:

1. Setting a very short decay time (e.g., 10 seconds)
2. Opening multiple tabs
3. Leaving them inactive
4. Checking that they get bookmarked and closed

## Original Extension

This is a modernized version of the original Tab Decay extension created 12 years ago by Daniel Green and contributors. The original extension had additional features like web archival and encryption, but those required external services that are no longer available.

## License

This project maintains the same license as the original Tab Decay extension.

## Support

For issues or questions about this modernized extension, please check the GitHub repository's issue tracker.