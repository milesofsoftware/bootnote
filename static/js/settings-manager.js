/**
 * Logger - loaded first so all other modules can use it
 */
const DEBUG = localStorage.getItem('debug') === 'true';

const logger = {
  info: (...args) => DEBUG && console.log('[INFO]', ...args),
  warn: (...args) => DEBUG && console.warn('[WARN]', ...args),
  error: (...args) => console.error('[ERROR]', ...args),
  debug: (...args) => DEBUG && console.debug('[DEBUG]', ...args)
};

window.setDebug = (val) => {
  localStorage.setItem('debug', val);
  console.log(`Debug mode ${val ? 'enabled' : 'disabled'}. Refresh to apply.`);
};

window.logger = logger;

/**
 * Client-first settings manager
 * - Stores settings in localStorage for instant access
 * - Syncs to server API for persistence
 */

/**
 * KeyboardManager - handles keyboard shortcuts with configurable hotkeys
 */
// Browser detection for shortcut defaults
const isFirefox = navigator.userAgent.toLowerCase().includes('firefox');

class KeyboardManager {
  constructor(settings) {
    this.settings = settings;
    this.shortcuts = new Map(); // action -> handler function
    this.boundListener = null;
  }

  /**
   * Parse hotkey string into normalized format
   * e.g., "meta+shift+p" -> { meta: true, shift: true, key: 'p' }
   * Note: 'ctrl' is treated as 'meta' (cross-platform Cmd/Ctrl)
   */
  parseHotkey(hotkey) {
    if (!hotkey) return null;
    
    const parts = hotkey.toLowerCase().split('+');
    const parsed = {
      meta: false,  // Represents both Cmd (Mac) and Ctrl (Windows/Linux)
      shift: false,
      alt: false,
      key: ''
    };
    
    parts.forEach(part => {
      if (part === 'ctrl' || part === 'control' || part === 'meta' || part === 'cmd' || part === 'command') {
        parsed.meta = true;
      } else if (part === 'shift') {
        parsed.shift = true;
      } else if (part === 'alt') {
        parsed.alt = true;
      } else {
        parsed.key = part;
      }
    });
    
    return parsed;
  }

  /**
   * Check if event matches hotkey
   */
  matchesHotkey(event, hotkey) {
    const parsed = this.parseHotkey(hotkey);
    if (!parsed) return false;
    
    // Check modifiers
    // Note: meta represents both Cmd (Mac) and Ctrl (Windows/Linux)
    const hasMetaKey = event.ctrlKey || event.metaKey;
    
    if (parsed.meta !== hasMetaKey) return false;
    if (parsed.shift !== (event.shiftKey || false)) return false;
    if (parsed.alt !== (event.altKey || false)) return false;
    
    // Check key (case-insensitive)
    return event.key.toLowerCase() === parsed.key.toLowerCase();
  }

  /**
   * Register a keyboard shortcut
   * @param {string} action - Action name (e.g., 'save', 'paste_code')
   * @param {Function} handler - Handler function (receives event)
   */
  register(action, handler) {
    this.shortcuts.set(action, handler);
    logger.debug(`Registered keyboard shortcut: ${action}`);
    
    // Start listening if this is the first shortcut
    if (this.shortcuts.size === 1) {
      this.startListening();
    }
  }

  /**
   * Unregister a keyboard shortcut
   */
  unregister(action) {
    this.shortcuts.delete(action);
    
    // Stop listening if no shortcuts remain
    if (this.shortcuts.size === 0) {
      this.stopListening();
    }
  }

  /**
   * Start listening for keyboard events
   */
  startListening() {
    if (this.boundListener) return;
    
    this.boundListener = (e) => this.handleKeyDown(e);
    document.addEventListener('keydown', this.boundListener);
    logger.debug('KeyboardManager: Started listening');
  }

  /**
   * Stop listening for keyboard events
   */
  stopListening() {
    if (!this.boundListener) return;
    
    document.removeEventListener('keydown', this.boundListener);
    this.boundListener = null;
    logger.debug('KeyboardManager: Stopped listening');
  }

  /**
   * Handle keydown events
   */
  handleKeyDown(e) {
    // Check each registered shortcut
    for (const [action, handler] of this.shortcuts.entries()) {
      const settingKey = `hotkey_${action}`;
      const hotkey = this.settings.get(settingKey);
      
      if (hotkey && this.matchesHotkey(e, hotkey)) {
        logger.debug(`Keyboard shortcut triggered: ${action} (${hotkey})`);
        
        // Call handler
        try {
          handler(e);
        } catch (err) {
          logger.error(`Keyboard shortcut handler error (${action}):`, err);
        }
        
        return; // Only trigger one shortcut per keypress
      }
    }
  }

  /**
   * Get all registered shortcuts with their current hotkeys
   */
  getShortcuts() {
    const result = {};
    for (const action of this.shortcuts.keys()) {
      const settingKey = `hotkey_${action}`;
      result[action] = this.settings.get(settingKey);
    }
    return result;
  }
}

class SettingsManager {
  constructor() {
    this.storageKey = 'bootnote-settings';
    this.listeners = new Set();
    this.syncTimeout = null;
    this.settings = this.loadSettings();
    this.keyboard = new KeyboardManager(this);
  }

  // Default settings
  getDefaults() {
    return {
      // Dashboard
      dashboard_sort: 'updated',
      dashboard_reverse: false,
      
      // Notes
      reuse_empty_notes: true,
      
      // Editor
      autosave_delay: 500,
      spellcheck_enabled: true,
      font_size: 18,
      mobile_font_size: 20,
      line_height: 1.6,
      theme: 'auto',
      show_char_count: true,
      
      // Keyboard Shortcuts (format: "modifier+key" or just "key")
      // Modifiers: meta (Cmd/Ctrl), shift, alt
      // Note: meta represents both Cmd (Mac) and Ctrl (Windows/Linux)
      hotkey_save: 'meta+s',
      hotkey_paste_code: isFirefox ? 'meta+shift+l' : 'meta+shift+p',
      hotkey_toggle_toolbar: 'meta+shift+o',
      hotkey_clear_format: 'meta+shift+k',
      hotkey_toggle_spellcheck: 'meta+shift+0',
      hotkey_close_toolbar: 'Escape'
    };
  }

  // Load settings from localStorage, fallback to defaults
  loadSettings() {
    try {
      const stored = localStorage.getItem(this.storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Firefox: don't let a non-Firefox default override the browser-specific default
        if (isFirefox && parsed.hotkey_paste_code && parsed.hotkey_paste_code !== this.getDefaults().hotkey_paste_code) {
          delete parsed.hotkey_paste_code;
        }
        // Merge with defaults to handle new settings
        return { ...this.getDefaults(), ...parsed };
      }
    } catch (err) {
      console.error('Failed to load settings from localStorage:', err);
    }
    
    return this.getDefaults();
  }

  // Save to localStorage
  saveToStorage() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.settings));
    } catch (err) {
      console.error('Failed to save settings to localStorage:', err);
    }
  }

  // Get a single setting
  get(key, defaultValue = null) {
    return this.settings[key] ?? defaultValue;
  }

  // Get all settings
  getAll() {
    return { ...this.settings };
  }

  // Set a single setting
  set(key, value) {
    this.settings[key] = value;
    this.saveToStorage();
    this.notifyListeners(key, value);
    this.scheduleSyncToServer();
  }

  // Set multiple settings at once
  setMany(updates) {
    Object.assign(this.settings, updates);
    this.saveToStorage();
    
    // Notify listeners for each changed key
    Object.entries(updates).forEach(([key, value]) => {
      this.notifyListeners(key, value);
    });
    
    this.scheduleSyncToServer();
  }

  // Subscribe to setting changes
  onChange(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback); // Return unsubscribe function
  }

  // Notify all listeners
  notifyListeners(key, value) {
    this.listeners.forEach(callback => {
      try {
        callback(key, value, this.settings);
      } catch (err) {
        console.error('Settings listener error:', err);
      }
    });
  }

  // Schedule a sync to server (debounced)
  scheduleSyncToServer() {
    clearTimeout(this.syncTimeout);
    this.syncTimeout = setTimeout(() => this.syncToServer(), 500);
  }

  // Sync to server
  async syncToServer() {
    try {
      const response = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.settings)
      });

      if (!response.ok) {
        console.error('Failed to sync settings to server:', response.status);
      }
    } catch (err) {
      console.error('Settings sync error:', err);
    }
  }

  // Load from server (useful for initial load or cross-device sync)
  async loadFromServer() {
    try {
      const response = await fetch('/api/settings');
      if (!response.ok) {
        console.error('Failed to load settings from server:', response.status);
        return false;
      }

      const serverSettings = await response.json();

      // Firefox uses a different default for paste_code because meta+shift+p
      // opens a private window. If the server still has the non-Firefox default,
      // the user never customized it — keep the Firefox-specific default.
      if (isFirefox && serverSettings.hotkey_paste_code && serverSettings.hotkey_paste_code !== this.getDefaults().hotkey_paste_code) {
        delete serverSettings.hotkey_paste_code;
      }

      // Server is source of truth for cross-device sync.
      // Merge: defaults < local < server (server wins for cross-device)
      const before = { ...this.settings };
      this.settings = { ...this.getDefaults(), ...this.settings, ...serverSettings };
      this.saveToStorage();
      
      // Notify listeners only for values that actually changed
      Object.entries(this.settings).forEach(([key, value]) => {
        if (before[key] !== value) {
          this.notifyListeners(key, value);
        }
      });

      return true;
    } catch (err) {
      // Offline or standalone mode — silently continue with local settings
      console.error('Failed to load settings from server:', err);
      return false;
    }
  }

  // Apply theme immediately (called on page load)
  applyTheme() {
    const theme = this.get('theme', 'auto');
    const cls = theme === 'auto'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark-mode' : 'light-mode')
      : `${theme}-mode`;

    // Apply to both <html> and <body> for consistency
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      el.classList.remove('light-mode', 'dark-mode');
      el.classList.add(cls);
    }
  }
}

// Create global instance
window.settings = new SettingsManager();

// Apply theme immediately
if (document.body) {
  window.settings.applyTheme();
} else {
  document.addEventListener('DOMContentLoaded', () => window.settings.applyTheme());
}

// Listen for system theme changes
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function() {
  if (window.settings.get('theme') === 'auto') {
    window.settings.applyTheme();
  }
});

// Re-apply theme when setting changes
window.settings.onChange((key, value) => {
  if (key === 'theme') {
    window.settings.applyTheme();
  }
});

// Sync settings from server on page load (cross-device sync)
document.addEventListener('DOMContentLoaded', () => {
  window.settings.loadFromServer();
});