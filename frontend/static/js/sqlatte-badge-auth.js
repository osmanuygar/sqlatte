(function() {
    'use strict';

    // ============================================
    // CONFIGURATION
    // ============================================
    const AUTH_WIDGET_CONFIG = {
        apiBase: (function() {
            if (window.location.protocol === 'file:') return 'http://localhost:8000';
            if (window.location.hostname === 'localhost' ||
                window.location.hostname === '127.0.0.1') {
                return 'http://localhost:8000';
            }
            const port = window.location.port || '8000';
            return window.location.protocol + '//' + window.location.hostname + ':' + port;
        })(),
        position: 'bottom-left',
        fullscreen: false,
        sessionStorageKey: 'sqlatte_auth_session',
        sessionTTL: 28800000, // 8 hours in ms
    };

    // ============================================
    // STATE MANAGEMENT
    // ============================================
    let isAuthenticated = false;
    let isModalOpen = false;
    let sessionId = null;
    let userInfo = null;
    let selectedTables = [];
    let currentSchema = '';
    let configData = null; // Server config (allowed DBs, catalogs, schemas)
    let conversationHistory = [];
    let showConversationHistory = false;
    let isHistoryPanelOpen = false;
    let isFavoritesPanelOpen = false;
    let isStatsPanelOpen = false;
    let isTokenPanelOpen = false;
    let queryHistory = [];
    let favorites = [];

    // Results cache
    window.sqlatteAuthResultsCache = {};

    // ============================================
    // HELPER: User-specific localStorage keys
    // ============================================
    function getHistoryKey() {
        if (!userInfo || !userInfo.username) {
            console.warn('⚠️ No userInfo, using default history key');
            return 'sqlatte_auth_history_default';
        }
        return `sqlatte_history_${userInfo.username}`;
    }

    function getFavoritesKey() {
        if (!userInfo || !userInfo.username) {
            console.warn('⚠️ No userInfo, using default favorites key');
            return 'sqlatte_auth_favorites_default';
        }
        return `sqlatte_favorites_${userInfo.username}`;
    }

    // YENİ FONKSIYON: Load conversation history
    async function loadConversationHistory() {
        if (!sessionId) return;

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/conversation/history`, {
                headers: {'X-Session-ID': sessionId}
            });

            if (response.ok) {
                const data = await response.json();
                conversationHistory = data.messages || [];
                console.log(`📜 Loaded ${conversationHistory.length} messages`);
            }
        } catch (error) {
            console.error('Failed to load history:', error);
        }
    }

    async function clearConversation() {
        if (!confirm('Clear conversation history?')) return;

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/conversation/clear`, {
                method: 'POST',
                headers: {'X-Session-ID': sessionId}
            });

            if (response.ok) {
                // Clear chat area
                const chatArea = document.getElementById('sqlatte-auth-chat-area');
                if (chatArea) {
                    chatArea.innerHTML = `
                        <div class="sqlatte-empty-state">
                            <svg width="48" height="48" viewBox="0 0 200 200">
                                <path d="M 60 70 L 68 145 Q 68 152 75 152 L 125 152 Q 132 152 132 145 L 140 70 Z"
                                      fill="#D4A574" opacity="0.3"/>
                                <ellipse cx="100" cy="70" rx="40" ry="9" fill="#D4A574" opacity="0.3"/>
                            </svg>
                            <h3>Conversation Cleared! ☕</h3>
                            <p>Start a fresh conversation.</p>
                        </div>
                    `;
                }
                showToast('✅ Conversation cleared', 'success');
            }
        } catch (error) {
            console.error('Failed to clear:', error);
            showToast('❌ Failed to clear', 'error');
        }
    }

    // YENİ FONKSIYON: Toggle history panel
    function toggleConversationHistory() {
        showConversationHistory = !showConversationHistory;
        const panel = document.getElementById('conversation-history-panel');

        if (showConversationHistory) {
            loadConversationHistory();
            panel.style.display = 'flex';
        } else {
            panel.style.display = 'none';
        }
    }


    // ============================================
    // CONFIG LOADING
    // ============================================
    async function loadServerConfig() {
        try {
            const url = `${AUTH_WIDGET_CONFIG.apiBase}/auth/config`;
            console.log('📡 Loading server config from:', url);
            const response = await fetch(url);
            if (response.ok) {
                configData = await response.json();
                console.log('✅ Server config loaded:', configData);
                console.log('✅ catalog_schema_map:', configData.catalog_schema_map);
                console.log('✅ allowed_catalogs:', configData.allowed_catalogs);
                return true;
            } else {
                console.error('❌ /auth/config returned:', response.status);
            }
        } catch (error) {
            console.error('❌ Failed to load server config:', error);
        }
        return false;
    }

    // ============================================
    // SESSION MANAGEMENT
    // ============================================
    function saveSession(data) {
        const session = {
            sessionId: data.session_id,
            userInfo: data.user_info,
            timestamp: Date.now()
        };
        localStorage.setItem(AUTH_WIDGET_CONFIG.sessionStorageKey, JSON.stringify(session));
        sessionId = data.session_id;
        userInfo = data.user_info;
        isAuthenticated = true;
    }

    function loadSession() {
        const stored = localStorage.getItem(AUTH_WIDGET_CONFIG.sessionStorageKey);
        if (!stored) return false;

        try {
            const session = JSON.parse(stored);
            const age = Date.now() - session.timestamp;

            if (age > AUTH_WIDGET_CONFIG.sessionTTL) {
                clearSession();
                return false;
            }

            sessionId = session.sessionId;
            userInfo = session.userInfo;
            isAuthenticated = true;
            return true;
        } catch (error) {
            clearSession();
            return false;
        }
    }

    function clearSession() {
        localStorage.removeItem(AUTH_WIDGET_CONFIG.sessionStorageKey);
        sessionId = null;
        userInfo = null;
        isAuthenticated = false;
        selectedTables = [];
        currentSchema = '';
    }

    async function validateSession() {
        if (!sessionId) return false;

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/validate`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Session-ID': sessionId
                }
            });
            return response.ok;
        } catch (error) {
            console.error('Session validation error:', error);
            return false;
        }
    }

    // ============================================
    // SQL SYNTAX HIGHLIGHTING
    // ============================================
    function highlightSQL(sql) {
        if (!sql) return '';

        let highlighted = sql
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        // SQL Keywords
        const keywords = [
            'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER',
            'ON', 'AND', 'OR', 'NOT', 'IN', 'LIKE', 'BETWEEN', 'IS', 'NULL',
            'ORDER BY', 'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET',
            'AS', 'DISTINCT', 'WITH', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END'
        ];

        const functions = [
            'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'CONCAT',
            'DATE', 'NOW', 'YEAR', 'MONTH', 'DAY', 'UPPER', 'LOWER'
        ];

        // Highlight comments
        highlighted = highlighted.replace(/(--.*)$/gm, '<span class="sql-comment">$1</span>');
        highlighted = highlighted.replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="sql-comment">$1</span>');

        // Highlight strings
        highlighted = highlighted.replace(/('(?:[^']|'')*')/g, '<span class="sql-string">$1</span>');

        // Highlight numbers
        highlighted = highlighted.replace(/\b(\d+\.?\d*)\b/g, '<span class="sql-number">$1</span>');

        // Highlight functions
        functions.forEach(func => {
            const regex = new RegExp(`\\b(${func})\\b`, 'gi');
            highlighted = highlighted.replace(regex, '<span class="sql-function">$1</span>');
        });

        // Highlight keywords
        keywords.forEach(keyword => {
            const regex = new RegExp(`\\b(${keyword.replace(' ', '\\s+')})\\b`, 'gi');
            highlighted = highlighted.replace(regex, '<span class="sql-keyword">$1</span>');
        });

        return highlighted;
    }

    // ============================================
    // CHART GENERATION
    // ============================================
    function generateChart(columns, data, chartType = 'auto') {
        if (!data || data.length === 0) return null;

        // Auto-detect chart type
        if (chartType === 'auto') {
            const hasNumericColumn = columns.some(col =>
                data.every(row => !isNaN(parseFloat(row[col])))
            );
            const hasDateColumn = columns.some(col =>
                data.some(row => !isNaN(Date.parse(row[col])))
            );

            if (hasDateColumn && hasNumericColumn) {
                chartType = 'line';
            } else if (data.length <= 20 && hasNumericColumn) {
                chartType = 'bar';
            } else {
                return null;
            }
        }

        const chartId = 'chart-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);

        setTimeout(() => {
            const canvas = document.getElementById(chartId);
            if (!canvas) return;

            const ctx = canvas.getContext('2d');
            const labelCol = columns[0];
            const valueCol = columns.find(col =>
                data.every(row => !isNaN(parseFloat(row[col])))
            ) || columns[1];

            new Chart(ctx, {
                type: chartType === 'line' ? 'line' : 'bar',
                data: {
                    labels: data.map(row => row[labelCol]),
                    datasets: [{
                        label: valueCol,
                        data: data.map(row => parseFloat(row[valueCol]) || 0),
                        backgroundColor: chartType === 'bar' ?
                            'rgba(212, 165, 116, 0.6)' : 'rgba(212, 165, 116, 0.2)',
                        borderColor: '#D4A574',
                        borderWidth: 2,
                        fill: chartType === 'line'
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false }
                    },
                    scales: {
                        y: { beginAtZero: true }
                    }
                }
            });
        }, 100);

        return `
            <div class="sqlatte-chart-container">
                <canvas id="${chartId}"></canvas>
            </div>
        `;
    }

    // ============================================
    // LOGIN FORM CREATION
    // ============================================
    function createLoginModal() {
        const modal = document.createElement('div');
        modal.id = 'sqlatte-auth-login-modal';
        modal.className = 'sqlatte-auth-modal';

        modal.innerHTML = `
            <div class="sqlatte-auth-modal-content">
                <div class="sqlatte-auth-header">
                    <h2>🔐 SQLatte Login</h2>
                    <button class="sqlatte-auth-close" onclick="SQLatteAuthWidget.closeLoginModal()">✕</button>
                </div>

                <div class="sqlatte-auth-body" id="sqlatte-auth-login-body">
                    <div class="sqlatte-auth-loading">Loading configuration...</div>
                </div>
            </div>
        `;

        // Load config and render form
        setTimeout(async () => {
            await loadServerConfig();
            renderLoginForm();
        }, 100);

        return modal;
    }

    function renderLoginForm() {
        const body = document.getElementById('sqlatte-auth-login-body');
        if (!body) return;

        if (!configData) {
            body.innerHTML = '<div class="sqlatte-error">❌ Failed to load configuration</div>';
            return;
        }

        const allowedDBs = configData.allowed_db_types || ['trino'];
        const catalogs = configData.allowed_catalogs || [];
        const schemas = configData.allowed_schemas || [];
        const catalogSchemaMap = configData.catalog_schema_map || {};  // YENİ

        body.innerHTML = `
            <form id="sqlatte-auth-login-form" onsubmit="event.preventDefault(); SQLatteAuthWidget.handleLogin();">

                <!-- Username -->
                <div class="sqlatte-form-group">
                    <label>Username</label>
                    <input type="text" id="sqlatte-username" required
                           placeholder="Enter your username" autocomplete="username" />
                </div>

                <!-- Password -->
                <div class="sqlatte-form-group">
                    <label>Password</label>
                    <input type="password" id="sqlatte-password" required
                           placeholder="Enter your password" autocomplete="current-password" />
                </div>

                <!-- Catalog (only if configured) -->
                ${catalogs.length > 0 ? `
                <div class="sqlatte-form-group">
                    <label>Catalog</label>
                    <select id="sqlatte-catalog" required
                            onchange="SQLatteAuthWidget.onCatalogChange(this.value)">
                        <option value="">Select catalog...</option>
                        ${catalogs.map(cat => `<option value="${cat}">${cat}</option>`).join('')}
                    </select>
                </div>
                ` : ''}

                <!-- Schema -->
                <!-- Eğer catalog_schema_map varsa: catalog seçilince dolacak (başta boş) -->
                <!-- Eğer eski flat list varsa: direkt dolu gelir -->
                ${catalogs.length > 0 ? `
                <div class="sqlatte-form-group">
                    <label>Schema</label>
                    <select id="sqlatte-schema" required>
                        <option value="">← Select a catalog first</option>
                    </select>
                </div>
                ` : schemas.length > 0 ? `
                <div class="sqlatte-form-group">
                    <label>Schema</label>
                    <select id="sqlatte-schema" required>
                        <option value="">Select schema...</option>
                        ${schemas.map(sch => `<option value="${sch}">${sch}</option>`).join('')}
                    </select>
                </div>
                ` : ''}

                <div class="sqlatte-form-actions">
                    <button type="submit" class="sqlatte-btn sqlatte-btn-primary">
                        Login
                    </button>
                </div>

                <div id="sqlatte-auth-error" class="sqlatte-error" style="display: none;"></div>
            </form>

            <div class="sqlatte-auth-info">
                <strong>📊 Database:</strong> ${configData.db_provider || 'Trino'}<br>
                ${catalogs.length > 0 ? `<strong>📚 Available Catalogs:</strong> ${catalogs.join(', ')}<br>` : ''}
                ${Object.keys(catalogSchemaMap).length > 0
                    ? Object.entries(catalogSchemaMap)
                        .map(([cat, schs]) => `<strong>📁 ${cat}:</strong> ${schs.join(', ')}`)
                        .join('<br>') + '<br>'
                    : schemas.length > 0
                        ? `<strong>📁 Available Schemas:</strong> ${schemas.join(', ')}`
                        : ''
                }
            </div>
        `;
    }

    function onCatalogChange(selectedCatalog) {
        const schemaSelect = document.getElementById('sqlatte-schema');
        if (!schemaSelect) {
            console.error('❌ onCatalogChange: #sqlatte-schema not found');
            return;
        }

        if (!selectedCatalog) {
            schemaSelect.innerHTML = '<option value="">← Select a catalog first</option>';
            return;
        }

        if (!configData) {
            console.error('❌ onCatalogChange: configData is null');
            schemaSelect.innerHTML = '<option value="">Config not loaded</option>';
            return;
        }

        const catalogSchemaMap = configData.catalog_schema_map || {};
        const fallbackSchemas = configData.allowed_schemas || [];

        console.log('🔍 onCatalogChange:', selectedCatalog);
        console.log('🔍 catalog_schema_map keys:', Object.keys(catalogSchemaMap));

        const availableSchemas = catalogSchemaMap[selectedCatalog] || fallbackSchemas;
        console.log('🔍 availableSchemas:', availableSchemas);

        if (availableSchemas.length === 0) {
            schemaSelect.innerHTML = '<option value="">No schemas available</option>';
            return;
        }

        schemaSelect.innerHTML = `
            <option value="">Select schema...</option>
            ${availableSchemas.map(sch => `<option value="${sch}">${sch}</option>`).join('')}
        `;

        if (availableSchemas.length === 1) {
            schemaSelect.value = availableSchemas[0];
        }
    }

    // ============================================
    // AUTHENTICATION HANDLERS
    // ============================================
    async function handleLogin() {
        const username = document.getElementById('sqlatte-username')?.value;
        const password = document.getElementById('sqlatte-password')?.value;
        const catalog = document.getElementById('sqlatte-catalog')?.value || null;
        const schema = document.getElementById('sqlatte-schema')?.value || 'default';
        const errorDiv = document.getElementById('sqlatte-auth-error');

        if (!username || !password) {
            showError(errorDiv, 'Please fill in all required fields');
            return;
        }

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username,
                    password,
                    database_type: configData.db_provider || 'trino',
                    host: configData.db_host || 'localhost',
                    port: configData.db_port || 8080,
                    catalog,
                    schema,
                    http_scheme: 'https'
                })
            });

            const data = await response.json();

            if (response.ok && data.success) {
                saveSession(data);
                closeLoginModal();
                openChatModal();
                await loadTablesAuth();
                loadFavorites(); // ✅ Login sonrası favorites'i DB'den yükle
                showToast('✅ Login successful!', 'success');
            } else {
                showError(errorDiv, data.message || 'Login failed');
            }
        } catch (error) {
            console.error('Login error:', error);
            showError(errorDiv, 'Connection error. Please try again.');
        }
    }

    async function logout() {
        try {
            if (sessionId) {
                await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/logout`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Session-ID': sessionId
                    }
                });
            }
        } catch (error) {
            console.error('Logout error:', error);
        }

        clearSession();
        closeChatModal();
        showToast('👋 Logged out', 'info');
    }

    // ============================================
    // CHAT MODAL CREATION
    // ============================================
    function createChatModal() {
        const modal = document.createElement('div');
        modal.id = 'sqlatte-auth-chat-modal';
        modal.className = 'sqlatte-auth-modal';

        modal.innerHTML = `
            <div class="sqlatte-modal-content ${AUTH_WIDGET_CONFIG.fullscreen ? 'sqlatte-modal-fullscreen' : ''}">

                <!-- Header -->
                <div class="sqlatte-modal-header">
                    <div class="sqlatte-modal-title">
                        <svg width="24" height="24" viewBox="0 0 200 200">
                            <defs>
                                <linearGradient id="auth-cup" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" style="stop-color:#A67C52;stop-opacity:1" />
                                    <stop offset="100%" style="stop-color:#8B6F47;stop-opacity:1" />
                                </linearGradient>
                            </defs>
                            <path d="M 60 70 L 68 145 Q 68 152 75 152 L 125 152 Q 132 152 132 145 L 140 70 Z" fill="url(#auth-cup)"/>
                            <ellipse cx="100" cy="70" rx="40" ry="9" fill="#D4A574"/>
                        </svg>
                        <span>🔐 SQLatte</span>
                        <span id="sqlatte-auth-user-badge" class="sqlatte-user-badge">👤 User</span>
                    </div>
                    <div class="sqlatte-modal-actions">
                        <button class="sqlatte-modal-btn sqlatte-modal-btn-labeled" onclick="SQLatteAuthWidget.toggleHistory()" title="Query History">
                            📜 History
                        </button>
                        <button class="sqlatte-modal-btn sqlatte-modal-btn-labeled" onclick="SQLatteAuthWidget.toggleFavorites()" title="Saved Favorites">
                            ⭐ Favorites
                        </button>
                        <button id="sqlatte-auth-stats-btn" class="sqlatte-modal-btn sqlatte-modal-btn-labeled" onclick="SQLatteAuthWidget.toggleStats()" title="Token Usage Stats">
                            📊 Usage
                        </button>
                        <button class="sqlatte-modal-btn sqlatte-modal-btn-labeled" onclick="SQLatteAuthWidget.toggleTokenPanel()" title="API Tokens for MCP">
                            🔑 API Tokens
                        </button>
                        <button class="sqlatte-modal-btn" onclick="SQLatteAuthWidget.clearConversation()" title="Clear Conversation">
                            🗑️
                        </button>
                        <button class="sqlatte-modal-btn" onclick="SQLatteAuthWidget.logout()" title="Logout">
                            🚪
                        </button>
                        <button class="sqlatte-modal-close" onclick="SQLatteAuthWidget.closeChatModal()" title="Close">
                            ✕
                        </button>
                    </div>
                </div>

                <!-- Toolbar with Table Selection -->
                <div class="sqlatte-modal-toolbar-extended">
                    <div class="sqlatte-toolbar-search">
                        <input type="text"
                               id="sqlatte-auth-table-search"
                               placeholder="🔍 Search tables..."
                               oninput="SQLatteAuthWidget.filterTables(this.value)"/>
                    </div>
                    <div class="sqlatte-toolbar-tables">
                        <label>📊 Tables:</label>
                        <select id="sqlatte-auth-table-select"
                                multiple
                                onchange="SQLatteAuthWidget.handleTableChange()">
                            <option value="">Loading...</option>
                        </select>
                        <small>Ctrl+Click for multiple</small>
                    </div>
                </div>

                <!-- Modal Body -->
                <div class="sqlatte-modal-body">
                    <div id="sqlatte-auth-history-panel" class="sqlatte-slide-panel" style="display: none;">
                        <div class="sqlatte-panel-empty">Loading...</div>
                    </div>

                    <div id="sqlatte-auth-favorites-panel" class="sqlatte-slide-panel" style="display: none;">
                        <div class="sqlatte-panel-empty">Loading...</div>
                    </div>

                    <div id="sqlatte-auth-stats-panel" class="sqlatte-slide-panel" style="display: none;">
                        <div class="sqlatte-panel-empty">Loading...</div>
                    </div>

                    <div id="sqlatte-auth-token-panel" class="sqlatte-slide-panel" style="display: none;">
                        <div class="sqlatte-token-panel-inner">
                            <h4 style="margin:0 0 8px 0; color:#8B4513;">🔑 API Tokens (MCP Access)</h4>
                            <p style="margin:0 0 12px 0; font-size:12px; color:#666;">
                                Generate a token to use in Claude MCP config instead of username/password.
                            </p>
                            <div style="display:flex; gap:8px; margin-bottom:12px; flex-wrap:wrap;">
                                <input id="sqlatte-token-desc" type="text" placeholder="Description (e.g. Claude MCP)"
                                    style="flex:1; min-width:120px; padding:6px 8px; border:1px solid #ddd; border-radius:4px; font-size:12px;"/>
                                <select id="sqlatte-token-ttl"
                                    style="padding:6px 8px; border:1px solid #ddd; border-radius:4px; font-size:12px;">
                                    <option value="24">24h</option>
                                    <option value="48">48h</option>
                                    <option value="168">7 days</option>
                                    <option value="720">30 days</option>
                                </select>
                                <button onclick="SQLatteAuthWidget.generateToken()"
                                    style="padding:6px 12px; background:#8B4513; color:#fff; border:none; border-radius:4px; cursor:pointer; font-size:12px;">
                                    + Generate
                                </button>
                            </div>
                            <div id="sqlatte-token-result" style="display:none; margin-bottom:12px; padding:10px; background:#f0f8f0; border:1px solid #4CAF50; border-radius:6px;">
                                <div style="font-size:11px; color:#2e7d32; margin-bottom:4px; font-weight:600;">✅ Token created — copy it now, it won't be shown again:</div>
                                <div style="display:flex; gap:6px; align-items:center;">
                                    <code id="sqlatte-token-value" style="flex:1; font-size:10px; word-break:break-all; background:#fff; padding:4px; border-radius:3px; border:1px solid #ccc;"></code>
                                    <button onclick="SQLatteAuthWidget.copyToken()"
                                        style="padding:4px 8px; background:#4CAF50; color:#fff; border:none; border-radius:4px; cursor:pointer; font-size:11px; white-space:nowrap;">
                                        📋 Copy
                                    </button>
                                </div>
                                <div style="margin-top:8px; font-size:10px; color:#555;">
                                    Add to Claude MCP config:
                                    <pre id="sqlatte-token-mcp-snippet" style="margin:4px 0 0 0; padding:6px; background:#1e1e1e; color:#d4d4d4; border-radius:4px; font-size:10px; overflow-x:auto;"></pre>
                                </div>
                            </div>
                            <div id="sqlatte-token-list" style="font-size:12px;">
                                <em style="color:#999;">Loading tokens...</em>
                            </div>
                        </div>
                    </div>

                    <div id="sqlatte-auth-chat-area" class="sqlatte-chat-area">
                        <div class="sqlatte-empty-state">
                            <svg width="48" height="48" viewBox="0 0 200 200">
                                <path d="M 60 70 L 68 145 Q 68 152 75 152 L 125 152 Q 132 152 132 145 L 140 70 Z"
                                      fill="#D4A574" opacity="0.3"/>
                                <ellipse cx="100" cy="70" rx="40" ry="9" fill="#D4A574" opacity="0.3"/>
                            </svg>
                            <h3>Welcome to SQLatte! ☕</h3>
                            <p>Select tables above, then ask me anything.</p>
                            <p class="text-xs">I can help you write queries and analyze data.</p>
                        </div>
                    </div>
                </div>

                <!-- Input Area -->
                <div class="sqlatte-input-container">
                    <textarea id="sqlatte-auth-input"
                              placeholder="Ask a question... (e.g., 'Show me top 10 customers')"
                              rows="2"></textarea>
                    <button id="sqlatte-auth-send-btn" onclick="SQLatteAuthWidget.sendMessage()">
                        Send →
                    </button>
                </div>
            </div>
        `;

        // Enter key handler
        setTimeout(() => {
            const input = document.getElementById('sqlatte-auth-input');
            if (input) {
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                    }
                });
            }
        }, 100);

        return modal;
    }

    // ============================================
    // TABLE MANAGEMENT
    // ============================================
    let allTables = []; // Store all tables globally

    async function loadTablesAuth() {
        if (!sessionId) return;

        const select = document.getElementById('sqlatte-auth-table-select');
        if (!select) return;

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/tables`, {
                headers: { 'X-Session-ID': sessionId }
            });

            if (!response.ok) throw new Error('Failed to load tables');

            const data = await response.json();
            allTables = data.tables || []; // Store globally

            updateTableList(allTables);

        } catch (error) {
            console.error('Error loading tables:', error);
            select.innerHTML = '<option disabled>Error loading tables</option>';
        }
    }

    function updateTableList(tables) {
        const select = document.getElementById('sqlatte-auth-table-select');
        if (!select) return;

        if (tables.length === 0) {
            select.innerHTML = '<option disabled>No tables available</option>';
        } else {
            select.innerHTML = tables.map(t => `<option value="${t}">${t}</option>`).join('');
        }
    }

    function filterTables(searchTerm) {
        const filtered = allTables.filter(table =>
            table.toLowerCase().includes(searchTerm.toLowerCase())
        );
        updateTableList(filtered);
    }


    async function handleTableChange() {
        const select = document.getElementById('sqlatte-auth-table-select');
        if (!select || !sessionId) return;

        selectedTables = Array.from(select.selectedOptions).map(opt => opt.value);

        if (selectedTables.length === 0) {
            currentSchema = '';
            return;
        }

        try {
            const endpoint = selectedTables.length === 1
                ? `/auth/schema/${selectedTables[0]}`
                : '/auth/schema/multiple';

            const options = {
                headers: {
                    'X-Session-ID': sessionId,
                    'Content-Type': 'application/json'
                }
            };

            if (selectedTables.length > 1) {
                options.method = 'POST';
                options.body = JSON.stringify({ tables: selectedTables });
            }

            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}${endpoint}`, options);
            const data = await response.json();

            currentSchema = selectedTables.length === 1
                ? data.schema
                : data.combined_schema;

        } catch (error) {
            console.error('Error loading schema:', error);
        }
    }

    // ============================================
    // MESSAGE HANDLING
    // ============================================
    function addMessage(role, content) {
        const chatArea = document.getElementById('sqlatte-auth-chat-area');
        if (!chatArea) return;

        const empty = chatArea.querySelector('.sqlatte-empty-state');
        if (empty) empty.remove();

        const messageDiv = document.createElement('div');
        messageDiv.className = `sqlatte-message sqlatte-message-${role}`;

        const avatar = document.createElement('div');
        avatar.className = 'sqlatte-message-avatar';
        avatar.textContent = role === 'user' ? '👤' : '☕';

        const contentDiv = document.createElement('div');
        contentDiv.className = 'sqlatte-message-content';
        contentDiv.innerHTML = content;

        messageDiv.appendChild(avatar);
        messageDiv.appendChild(contentDiv);
        chatArea.appendChild(messageDiv);

        chatArea.scrollTop = chatArea.scrollHeight;
    }

    async function sendMessage() {
        if (!sessionId) {
            showToast('❌ Please login first', 'error');
            return;
        }

        const input = document.getElementById('sqlatte-auth-input');
        const sendBtn = document.getElementById('sqlatte-auth-send-btn');

        if (!input || !input.value.trim()) return;

        const question = input.value.trim();
        input.value = '';
        input.disabled = true;
        sendBtn.disabled = true;

        addMessage('user', escapeHtml(question));
        addMessage('assistant', '<div class="sqlatte-loading"></div>');

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/query`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Session-ID': sessionId
                },
                body: JSON.stringify({
                    question,
                    tables: selectedTables,
                    schema: currentSchema
                })
            });

            const data = await response.json();

            // Response handling (MEVCUT KOD - DEĞİŞMEDİ)
            // Remove loading
            const chatArea = document.getElementById('sqlatte-auth-chat-area');
            const messages = chatArea.querySelectorAll('.sqlatte-message-assistant');
            const lastMsg = messages[messages.length - 1];
            if (lastMsg) lastMsg.remove();

            // Handle responses
            if (data.response_type === 'warning') {
                const sqlBlock = data.sql
                    ? `<pre class="sqlatte-warning-sql">${escapeHtml(data.sql)}</pre>`
                    : '';
                addMessage('assistant', `
                    <div class="sqlatte-security-warning">
                        <strong>🔒 Security Warning: Only SELECT queries are allowed</strong><br>
                        <span>${escapeHtml(data.reason || data.message || '')}</span>
                        ${sqlBlock}
                    </div>`);
            } else if (data.response_type === 'chat' || data.intent_info?.intent === 'chat') {
                const chatMessage = data.message || 'I can help you!';
                const formattedMessage = markdownToHtml(chatMessage);
                addMessage('assistant', formattedMessage);

                console.log('✅ Chat response displayed');
            } else if (data.error) {
                addMessage('assistant', `<div class="sqlatte-error">❌ ${escapeHtml(data.error)}</div>`);
            } else {
                // ✅ FIX: Generate queryId ONCE and use it everywhere
                const queryId = data.query_id || ('query_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));

                const formatted = formatTable(
                    data.columns,
                    data.data,
                    queryId,  // ✅ Use same queryId
                    data.sql,
                    data.explanation,
                    data.execution_skipped,
                    data.awaiting_confirmation,
                    data.cost_estimate
                );
                addMessage('assistant', formatted);

                // ✅ Save to history with SAME queryId
                saveToHistory(question, data, queryId);
            }

            // YENİ: Reload conversation history
            if (showConversationHistory) {
                await loadConversationHistory();
            }


        } catch (error) {
            console.error('Query error:', error);
            const chatArea = document.getElementById('sqlatte-auth-chat-area');
            const messages = chatArea.querySelectorAll('.sqlatte-message-assistant');
            const lastMsg = messages[messages.length - 1];
            if (lastMsg) lastMsg.remove();
            addMessage('assistant', '<div class="sqlatte-error">❌ Connection error</div>');
        } finally {
            input.disabled = false;
            sendBtn.disabled = false;
            input.focus();
        }


    }

    // ============================================
    // TABLE FORMATTING
    // ============================================


    function handleChartClick(resultId) {
        const cached = window.sqlatteAuthResultsCache[resultId];
        if (!cached) {
            console.error('❌ No cached data for resultId:', resultId);
            alert('Chart data not found. Please run the query again.');
            return;
        }

        const { columns, data } = cached;

        if (!columns || !data || !Array.isArray(data) || data.length === 0) {
            console.error('❌ Invalid cached data:', { columns, data });
            alert('Invalid data for charting. Please run the query again.');
            return;
        }

        console.log('✅ Opening chart config with:', {
            columns: columns.length,
            rows: data.length,
            firstRow: data[0]
        });

        showChartConfigModal(columns, data, resultId);
    }

    function showChartConfigModal(columns, data, resultId) {
        // Detect column types
        const dimensionCols = [];
        const metricCols = [];

        columns.forEach(col => {
            const hasNumeric = data.some(row => typeof row[col] === 'number');
            const hasDate = data.some(row => {
                const val = row[col];
                return typeof val === 'string' && !isNaN(Date.parse(val));
            });

            if (hasNumeric) {
                metricCols.push(col);
            }
            if (!hasNumeric || hasDate) {
                dimensionCols.push(col);
            }
        });

        if (metricCols.length === 0) {
            alert('No numeric columns found for charting');
            return;
        }

        const modal = document.createElement('div');
        modal.className = 'sqlatte-chart-config-modal';
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0, 0, 0, 0.8);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 999999;
        `;

        const content = document.createElement('div');
        content.style.cssText = `
            background: #1a1a1a;
            padding: 24px;
            border-radius: 12px;
            max-width: 500px;
            width: 90%;
            color: #e0e0e0;
        `;

        content.innerHTML = `
            <h3 style="margin: 0 0 20px 0; color: #D4A574;">📊 Chart Configuration</h3>

            <div style="margin-bottom: 20px;">
                <label style="display: block; margin-bottom: 8px; font-weight: 500;">
                    Dimension (X-axis):
                </label>
                <select id="chart-dimension" style="width: 100%; padding: 8px; background: #2a2a2a; color: #e0e0e0; border: 1px solid #444; border-radius: 6px;">
                    <option value="">-- Select dimension --</option>
                    ${dimensionCols.map(col => `<option value="${col}">${col}</option>`).join('')}
                </select>
            </div>

            <div style="margin-bottom: 20px;">
                <label style="display: block; margin-bottom: 8px; font-weight: 500;">
                    Metrics (Y-axis):
                </label>
                <div id="chart-metrics" style="background: #2a2a2a; border: 1px solid #444; border-radius: 6px; padding: 12px; max-height: 200px; overflow-y: auto;">
                    ${metricCols.map(col => `
                        <label style="display: block; padding: 6px 0; cursor: pointer;">
                            <input type="checkbox" value="${col}" style="margin-right: 8px;" />
                            ${col}
                        </label>
                    `).join('')}
                </div>
                <small style="color: #999; display: block; margin-top: 4px;">
                    Select one or more metrics
                </small>
            </div>

            <div style="margin-bottom: 20px;">
                <label style="display: block; margin-bottom: 8px; font-weight: 500;">
                    Chart Type:
                </label>
                <select id="chart-type" style="width: 100%; padding: 8px; background: #2a2a2a; color: #e0e0e0; border: 1px solid #444; border-radius: 6px;">
                    <option value="bar">Bar Chart</option>
                    <option value="line">Line Chart</option>
                    <option value="pie">Pie Chart</option>
                </select>
            </div>

            <div style="display: flex; gap: 10px; justify-content: flex-end;">
                <button id="chart-cancel" style="padding: 10px 20px; background: #333; color: #e0e0e0; border: none; border-radius: 6px; cursor: pointer;">
                    Cancel
                </button>
                <button id="chart-generate" style="padding: 10px 20px; background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%); color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 500;">
                    Generate Chart
                </button>
            </div>
        `;

        modal.appendChild(content);
        document.body.appendChild(modal);

        document.getElementById('chart-cancel').onclick = () => modal.remove();

        document.getElementById('chart-generate').onclick = () => {
            const dimension = document.getElementById('chart-dimension').value;
            const metricCheckboxes = document.querySelectorAll('#chart-metrics input[type="checkbox"]:checked');
            const selectedMetrics = Array.from(metricCheckboxes).map(cb => cb.value);
            const chartType = document.getElementById('chart-type').value;

            if (!dimension) {
                alert('Please select a dimension');
                return;
            }

            if (selectedMetrics.length === 0) {
                alert('Please select at least one metric');
                return;
            }

            modal.remove();
            generateChart(columns, data, resultId, dimension, selectedMetrics, chartType);
        };
    }

    function generateChart(columns, data, resultId, dimension, metrics, chartType) {

    // =====================
    // VALIDATIONS
    // =====================
    if (!data || !Array.isArray(data) || data.length === 0) {
        console.error('❌ Invalid data for chart:', data);
        alert('No data available for charting');
        return;
    }

    if (!columns || !Array.isArray(columns) || columns.length === 0) {
        console.error('❌ Invalid columns for chart:', columns);
        alert('No columns available for charting');
        return;
    }

    if (!dimension || !metrics || metrics.length === 0) {
        console.error('❌ Invalid dimension/metrics:', { dimension, metrics });
        alert('Please select dimension and metrics');
        return;
    }

    // =====================
    // LOAD CHART.JS IF NEEDED
    // =====================
    if (typeof Chart === 'undefined') {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
        script.onload = () =>
            generateChart(columns, data, resultId, dimension, metrics, chartType);
        document.head.appendChild(script);
        return;
    }

    // =====================
    // RANDOM COLOR GENERATOR
    // =====================
    function randomColor(alpha = 0.85) {
        const r = Math.floor(Math.random() * 156) + 50;
        const g = Math.floor(Math.random() * 156) + 50;
        const b = Math.floor(Math.random() * 156) + 50;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    // =====================
    // LABELS
    // =====================
    const labels = data.map(row => {
        const val = row[dimension];
        return val !== null && val !== undefined ? String(val) : 'N/A';
    });

    // =====================
    // DATASETS
    // =====================
    let datasets;

    if (chartType === 'pie') {
        const metric = metrics[0]; // pie için tek metric
        datasets = [{
            label: metric,
            data: data.map(row => Number(row[metric]) || 0),
            backgroundColor: labels.map(() => randomColor(0.9)),
            borderColor: '#1a1a1a',
            borderWidth: 2
        }];
    } else {
        datasets = metrics.map(metric => {
            const color = randomColor();
            return {
                label: metric,
                data: data.map(row => Number(row[metric]) || 0),
                backgroundColor: chartType === 'line' ? color : color,
                borderColor: color,
                borderWidth: 2,
                fill: chartType !== 'line',
                tension: chartType === 'line' ? 0.4 : 0
            };
        });
    }

    // =====================
    // MODAL UI
    // =====================
    const chartModal = document.createElement('div');
    chartModal.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.95);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 999999;
        padding: 20px;
    `;

    const chartContainer = document.createElement('div');
    chartContainer.style.cssText = `
        background: linear-gradient(135deg, #1a1a1a 0%, #2d2d2d 100%);
        padding: 24px;
        border-radius: 12px;
        max-width: 1200px;
        width: 100%;
        max-height: 90vh;
        overflow-y: auto;
    `;

    chartContainer.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
            <h3 style="margin:0;color:#e5e5e5;">
                📊 ${dimension} vs ${metrics.join(', ')}
            </h3>
            <button id="close-chart"
                style="background:#333;color:white;border:none;padding:8px 16px;
                border-radius:6px;cursor:pointer;">
                Close
            </button>
        </div>
        <div style="position:relative;height:500px;">
            <canvas id="chart-canvas-${resultId}"></canvas>
        </div>
    `;

    chartModal.appendChild(chartContainer);
    document.body.appendChild(chartModal);

    // =====================
    // CHART INIT
    // =====================
    const ctx = document
        .getElementById(`chart-canvas-${resultId}`)
        .getContext('2d');

    new Chart(ctx, {
        type: chartType === 'pie'
            ? 'pie'
            : chartType === 'line'
                ? 'line'
                : 'bar',
        data: {
            labels,
            datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    labels: { color: '#e0e0e0' }
                },
                tooltip: chartType === 'pie' ? {
                    callbacks: {
                        label: ctx => {
                            const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                            const value = ctx.raw;
                            const pct = total ? ((value / total) * 100).toFixed(1) : 0;
                            return `${ctx.label}: ${value} (${pct}%)`;
                        }
                    }
                } : {}
            },
            scales: chartType !== 'pie' ? {
                x: {
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#333' }
                },
                y: {
                    beginAtZero: true,
                    ticks: { color: '#e0e0e0' },
                    grid: { color: '#333' }
                }
            } : {}
        }
    });

    // =====================
    // CLOSE HANDLERS
    // =====================
    document.getElementById('close-chart').onclick = () => chartModal.remove();
    chartModal.onclick = e => {
        if (e.target === chartModal) chartModal.remove();
    };
}


    function normalizeRows(columns, data) {
        if (!Array.isArray(data) || data.length === 0) return [];
        // Zaten object ise hiç dokunma
        if (typeof data[0] === 'object' && !Array.isArray(data[0])) {
            return data;
        }
        // Array-of-array → object[]
        return data.map(row => {
            const obj = {};
            columns.forEach((col, i) => {
                obj[col] = row[i];
            });
            return obj;
        });
    }

    /**
     * Renders the actual results table + toolbar for a resultId already
     * seeded in window.sqlatteAuthResultsCache. Shared by formatTable() and
     * by confirmExecute() once a held-back query is confirmed and run.
     */
    function renderResultsTable(resultId, columns, data, queryId) {
        const normalizedData = normalizeRows(columns, data);
        window.sqlatteAuthResultsCache[resultId] = { columns, data: normalizedData };

        let html = `
            <div class="sqlatte-table-actions">
                <button onclick="SQLatteAuthWidget.exportToCSV('${resultId}')">📥 CSV</button>
                <button onclick="SQLatteAuthWidget.handleChartClick('${resultId}')">📊 Chart</button>
                <button onclick="SQLatteAuthWidget.addToFavorites('${queryId}')">⭐ Save</button>
            </div>
            <div class="sqlatte-table-wrapper">
                <table class="sqlatte-table">
                    <thead>
                        <tr>${columns.map(col => `<th>${escapeHtml(col)}</th>`).join('')}</tr>
                    </thead>
                    <tbody>
                        ${normalizedData.slice(0, 100).map(row => `
                            <tr>${columns.map(col => `<td>${escapeHtml(String(row[col] ?? ''))}</td>`).join('')}</tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;

        if (data.length > 100) {
            html += `<div class="sqlatte-table-footer">Showing first 100 of ${data.length} rows</div>`;
        }

        return html;
    }

    /**
     * Renders the "~X GB will be scanned (~$Y)" line shown next to the
     * confirm-execute prompt. BigQuery-only — returns '' when there's no
     * estimate to show.
     */
    function formatCostEstimate(costEstimate) {
        if (!costEstimate || typeof costEstimate.gb_processed !== 'number') return '';
        const gb = costEstimate.gb_processed;
        const size = gb >= 1
            ? `~${gb.toFixed(2)} GB`
            : `~${Math.round(gb * 1024)} MB`;
        const cost = (typeof costEstimate.estimated_usd === 'number')
            ? `, ~$${costEstimate.estimated_usd.toFixed(4)}`
            : '';
        return ` <span class="sqlatte-cost-estimate">(${size} taranacak${cost})</span>`;
    }

    /**
     * Handles the "Evet/Hayır" buttons under a held-back query
     * (data.awaiting_confirmation). Confirms/discards it via /auth/query/confirm,
     * then swaps the confirm block for the outcome in place.
     */
    async function confirmExecute(resultId, execute) {
        const container = document.getElementById(`confirm-${resultId}`);
        if (!container) return;

        container.innerHTML = `<span class="sqlatte-loading"></span> ${execute ? 'Çalıştırılıyor...' : 'İşleniyor...'}`;

        try {
            const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/query/confirm`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
                body: JSON.stringify({ execute })
            });

            if (!response.ok) {
                const error = await response.json().catch(() => ({}));
                throw new Error(error.detail || 'Query execution failed');
            }

            const result = await response.json();

            if (!execute) {
                container.innerHTML = '<div style="opacity: 0.7;">Tamam, sorgu çalıştırılmadı.</div>';
                return;
            }

            container.outerHTML = result.data && result.data.length
                ? renderResultsTable(resultId, result.columns, result.data, result.query_id)
                : '<div style="opacity: 0.7;">No results returned.</div>';
        } catch (error) {
            container.innerHTML = `<div class="sqlatte-error">❌ ${escapeHtml(error.message)}</div>`;
        }
    }

    function formatTable(columns, data, queryId = null, sql = null, explanation = null, executionSkipped = false, awaitingConfirmation = false, costEstimate = null) {
        const hasData = data && data.length > 0;

        if (!hasData && !awaitingConfirmation && !executionSkipped && !sql) {
            return '<div style="opacity: 0.7; margin-top: 8px;">No results returned.</div>';
        }

        // FIX: Generate queryId if not provided
        if (!queryId && sql) {
            queryId = 'query_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
            console.log('🔍 Generated queryId:', queryId);
        } else {
            console.log('🔍 Using provided queryId:', queryId);
        }

        const resultId = 'result-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);

        let html = '';

        // Explanation
        if (explanation) {
            const formattedExplanation = markdownToHtml(explanation);
            html += `<div class="sqlatte-explanation"><strong>💡 Explanation:</strong><br>${formattedExplanation}</div>`;
        }

        // SQL Code with Highlighting
        if (sql) {
            const sqlId = 'sql-' + resultId;
            html += `
                <div class="sqlatte-sql-container">
                    <div class="sqlatte-sql-toolbar" style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; padding: 8px 12px; background: rgba(255,255,255,0.05); border-radius: 6px;">
                    <div class="sqlatte-sql-label" style="font-size: 12px; font-weight: 600; color: #888; text-transform: uppercase; letter-spacing: 0.5px;">Generated SQL</div>
                </div>
                    </div>
                    <div class="sqlatte-sql-code">
                        <pre><code id="${sqlId}" data-raw-sql="${escapeHtml(sql)}">${highlightSQL(sql)}</code></pre>
                    </div>
                </div>
            `;
        }

        // Results
        if (awaitingConfirmation) {
            const costLine = formatCostEstimate(costEstimate);
            html += `
                <div class="sqlatte-confirm-execute" id="confirm-${resultId}">
                    <p class="sqlatte-confirm-text">🤔 Bu sorguyu çalıştırıp verileri getireyim mi?${costLine}</p>
                    <div class="sqlatte-confirm-actions">
                        <button class="sqlatte-confirm-yes" onclick="SQLatteAuthWidget.confirmExecute('${resultId}', true)">✅ Evet, çalıştır</button>
                        <button class="sqlatte-confirm-no" onclick="SQLatteAuthWidget.confirmExecute('${resultId}', false)">❌ Hayır, gerek yok</button>
                    </div>
                </div>`;
        } else if (executionSkipped) {
            html += '<div style="opacity: 0.75; margin-top: 8px;">⏭️ Query not executed in this environment — copy the SQL above to run it yourself.</div>';
        } else if (!hasData) {
            html += '<div style="opacity: 0.7; margin-top: 8px;">No results returned.</div>';
        } else {
            html += renderResultsTable(resultId, columns, data, queryId);
        }

        return html;
    }

    // ============================================
    // HISTORY & FAVORITES
    // ============================================
    function saveToHistory(question, data, queryId = null) {
        if (!data.sql) return;

        // Use provided queryId or generate new one
        const id = queryId || ('query_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5));

        const historyItem = {
            id: id,
            question: question,
            sql: data.sql,
            tables: selectedTables || [],
            row_count: data.row_count || (data.data ? data.data.length : 0),
            timestamp: new Date().toISOString()
        };

        queryHistory.push(historyItem);

        // Keep last 50
        if (queryHistory.length > 50) {
            queryHistory = queryHistory.slice(-50);
        }

        // ✅ User-specific key
        localStorage.setItem(getHistoryKey(), JSON.stringify(queryHistory));
    }

    function loadHistory() {
        // ✅ User-specific key
        const stored = localStorage.getItem(getHistoryKey());
        if (stored) {
            try {
                queryHistory = JSON.parse(stored);
            } catch (e) {
                queryHistory = [];
            }
        }
    }

    function loadFavorites() {
        if (!sessionId) {
            // Session yoksa localStorage fallback
            const stored = localStorage.getItem(getFavoritesKey());
            if (stored) {
                try { favorites = JSON.parse(stored); } catch (e) { favorites = []; }
            }
            return;
        }

        fetch(`${AUTH_WIDGET_CONFIG.apiBase}/favorites?limit=50`, {
            headers: { 'X-Session-ID': sessionId }
        })
        .then(r => r.json())
        .then(data => {
            favorites = data.favorites || [];
            // localStorage cache güncelle
            localStorage.setItem(getFavoritesKey(), JSON.stringify(favorites));
            if (isFavoritesPanelOpen) renderFavoritesPanel();
        })
        .catch(() => {
            // API hata verirse localStorage'dan yükle
            const stored = localStorage.getItem(getFavoritesKey());
            if (stored) {
                try { favorites = JSON.parse(stored); } catch (e) { favorites = []; }
            }
        });
    }

    function toggleHistory() {
        isHistoryPanelOpen = !isHistoryPanelOpen;
        const panel = document.getElementById('sqlatte-auth-history-panel');

        console.log('🔍 toggleHistory called, isOpen:', isHistoryPanelOpen);
        console.log('🔍 Panel element:', panel);

        if (isHistoryPanelOpen) {
            // Close favorites if open
            if (isFavoritesPanelOpen) {
                toggleFavorites();
            }

            renderHistoryPanel();
            panel.style.display = 'flex';
            console.log('🔍 Before transform - display:', panel.style.display, 'transform:', panel.style.transform);
            // FIX: Animate panel into view
            setTimeout(() => {
                panel.style.transform = 'translateX(0)';
                console.log('🔍 After transform - transform:', panel.style.transform);
            }, 10);
            console.log('📜 History panel opened');
        } else {
            panel.style.transform = 'translateX(-100%)';
            console.log('🔍 Closing - transform:', panel.style.transform);
            // Wait for animation before hiding
            setTimeout(() => {
                panel.style.display = 'none';
                console.log('🔍 After timeout - display:', panel.style.display);
            }, 300);
            console.log('📜 History panel closed');
        }
    }

    function renderHistoryPanel() {
        const panel = document.getElementById('sqlatte-auth-history-panel');
        if (!panel) return;

        // ✅ User-specific key - Load from localStorage
        const stored = localStorage.getItem(getHistoryKey());
        if (stored) {
            try {
                queryHistory = JSON.parse(stored);
            } catch (e) {
                queryHistory = [];
            }
        }

        if (queryHistory.length === 0) {
            panel.innerHTML = `
                <div class="sqlatte-panel-header">
                    <h3>📜 Query History</h3>
                    <button onclick="SQLatteAuthWidget.toggleHistory()">✕</button>
                </div>
                <div class="sqlatte-panel-empty">
                    <div style="font-size: 48px; margin-bottom: 16px; opacity: 0.3;">📜</div>
                    <p style="color: #888; margin: 0;">No history yet</p>
                    <small style="color: #666; font-size: 11px;">Your queries will appear here</small>
                </div>
            `;
            return;
        }

        let html = `
            <div class="sqlatte-panel-header">
                <h3>📜 History (${queryHistory.length})</h3>
                <div style="display: flex; gap: 8px;">
                    <button onclick="SQLatteAuthWidget.clearHistory()" title="Clear All" style="padding: 4px 8px;">Clear</button>
                    <button onclick="SQLatteAuthWidget.toggleHistory()" style="padding: 4px 8px;">✕</button>
                </div>
            </div>
            <div class="sqlatte-panel-list">
        `;

        // Reverse to show newest first
        queryHistory.slice().reverse().forEach((item) => {
            const safeQuestion = escapeHtml(item.question || 'Unnamed query');
            const date = new Date(item.timestamp).toLocaleString();

            html += `
                <div class="sqlatte-history-item" onclick="SQLatteAuthWidget.rerunQuestion('${safeQuestion.replace(/'/g, "\\'")}')">
                    <div class="sqlatte-history-question">${safeQuestion}</div>
                    <div class="sqlatte-history-time">${date}</div>
                </div>
            `;
        });

        html += '</div>';
        panel.innerHTML = html;
    }



    function clearHistory() {
        if (!confirm('Clear all query history?')) return;

        queryHistory = [];
        // ✅ User-specific key
        localStorage.removeItem(getHistoryKey());
        renderHistoryPanel();
        showToast('✅ History cleared', 'success');
    }

    function toggleFavorites() {
        isFavoritesPanelOpen = !isFavoritesPanelOpen;
        const panel = document.getElementById('sqlatte-auth-favorites-panel');

        console.log('🔍 toggleFavorites called, isOpen:', isFavoritesPanelOpen);
        console.log('🔍 Panel element:', panel);

        if (isFavoritesPanelOpen) {
            // Close history if open
            if (isHistoryPanelOpen) {
                toggleHistory();
            }

            renderFavoritesPanel();
            panel.style.display = 'flex';
            console.log('🔍 Before transform - display:', panel.style.display, 'transform:', panel.style.transform);
            // FIX: Animate panel into view
            setTimeout(() => {
                panel.style.transform = 'translateX(0)';
                console.log('🔍 After transform - transform:', panel.style.transform);
            }, 10);
            console.log('⭐ Favorites panel opened');
        } else {
            panel.style.transform = 'translateX(-100%)';
            console.log('🔍 Closing - transform:', panel.style.transform);
            // Wait for animation before hiding
            setTimeout(() => {
                panel.style.display = 'none';
                console.log('🔍 After timeout - display:', panel.style.display);
            }, 300);
            console.log('⭐ Favorites panel closed');
        }
    }

    function renderFavoritesPanel() {
        const panel = document.getElementById('sqlatte-auth-favorites-panel');
        if (!panel) return;

        if (favorites.length === 0) {
            panel.innerHTML = `
                <div class="sqlatte-panel-header">
                    <h3>⭐ Favorites</h3>
                    <button onclick="SQLatteAuthWidget.toggleFavorites()">✕</button>
                </div>
                <div class="sqlatte-panel-empty">
                    <div style="font-size: 48px; margin-bottom: 16px;">⭐</div>
                    <p>No favorites yet</p>
                    <small>Save queries to access them quickly</small>
                </div>
            `;
            return;
        }

        let html = `
            <div class="sqlatte-panel-header">
                <h3>⭐ Favorites (${favorites.length})</h3>
                <button onclick="SQLatteAuthWidget.toggleFavorites()">✕</button>
            </div>
            <div class="sqlatte-panel-list">
        `;

        favorites.forEach((item) => {
            const safeQuestion = escapeHtml(item.question || item.favorite_name || item.name || 'Unnamed favorite');
            const tables = item.tables && item.tables.length > 0 ? item.tables.join(', ') : null;

            html += `
                <div class="sqlatte-history-item" onclick="SQLatteAuthWidget.useQuery(${JSON.stringify(item).replace(/"/g, '&quot;')})">
                    <div class="sqlatte-history-question">${safeQuestion}</div>
                    ${tables ? `<div style="color:#888;font-size:11px;margin-top:4px;">📋 ${escapeHtml(tables)}</div>` : ''}
                    <button onclick="event.stopPropagation(); SQLatteAuthWidget.removeFavorite('${item.id}')"
                            style="position: absolute; right: 10px; top: 10px; background: transparent; border: none; cursor: pointer; font-size: 16px;">
                        🗑️
                    </button>
                </div>
            `;
        });

        html += '</div>';
        panel.innerHTML = html;
    }

    function removeFavorite(id) {
        if (!sessionId) {
            // Session yoksa sadece localStorage
            favorites = favorites.filter(f => f.id !== id);
            localStorage.setItem(getFavoritesKey(), JSON.stringify(favorites));
            renderFavoritesPanel();
            showToast('✅ Removed from favorites', 'success');
            return;
        }

        fetch(`${AUTH_WIDGET_CONFIG.apiBase}/favorites/${id}`, {
            method: 'DELETE',
            headers: { 'X-Session-ID': sessionId }
        })
        .then(r => r.json())
        .then(() => {
            favorites = favorites.filter(f => f.id !== id);
            localStorage.setItem(getFavoritesKey(), JSON.stringify(favorites));
            renderFavoritesPanel();
            showToast('✅ Removed from favorites', 'success');
        })
        .catch(() => {
            showToast('❌ Failed to remove', 'error');
        });
    }

    function toggleStats() {
        isStatsPanelOpen = !isStatsPanelOpen;
        const panel = document.getElementById('sqlatte-auth-stats-panel');

        if (isStatsPanelOpen) {
            if (isHistoryPanelOpen) toggleHistory();
            if (isFavoritesPanelOpen) toggleFavorites();

            panel.style.display = 'flex';
            setTimeout(() => { panel.style.transform = 'translateX(0)'; }, 10);
            renderStatsPanel();
        } else {
            panel.style.transform = 'translateX(-100%)';
            setTimeout(() => { panel.style.display = 'none'; }, 300);
        }
    }

    async function renderStatsPanel() {
        const panel = document.getElementById('sqlatte-auth-stats-panel');
        if (!panel) return;

        panel.innerHTML = `
            <div class="sqlatte-panel-header">
                <h3>📊 Token Usage</h3>
                <button onclick="SQLatteAuthWidget.toggleStats()">✕</button>
            </div>
            <div class="sqlatte-panel-empty" style="padding: 24px;">
                <div style="opacity:0.5;">Loading stats...</div>
            </div>
        `;

        try {
            const res = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/user-stats`, {
                headers: { 'X-Session-ID': sessionId }
            });
            if (!res.ok) throw new Error('Failed');
            const data = await res.json();

            if (!data.available) {
                panel.innerHTML = `
                    <div class="sqlatte-panel-header">
                        <h3>📊 Token Usage</h3>
                        <button onclick="SQLatteAuthWidget.toggleStats()">✕</button>
                    </div>
                    <div class="sqlatte-panel-empty" style="padding: 24px; text-align:center;">
                        <div style="font-size:32px;margin-bottom:12px;">📊</div>
                        <p style="color:#888;margin:0;">Analytics not enabled</p>
                    </div>
                `;
                return;
            }

            const fmt = (n) => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
            const opLabels = { intent_detection: '🎯 Intent', sql_generation: '🛠 SQL Gen', chat_response: '💬 Chat' };

            let opsHtml = '';
            if (data.by_operation && data.by_operation.length > 0) {
                data.by_operation.forEach(op => {
                    const label = opLabels[op.operation_type] || op.operation_type;
                    opsHtml += `
                        <div class="sqlatte-stats-op-row">
                            <span class="sqlatte-stats-op-label">${label}</span>
                            <span class="sqlatte-stats-op-val">${fmt(op.total_tokens)} tokens</span>
                            <span class="sqlatte-stats-op-calls">${op.calls} calls</span>
                        </div>
                    `;
                });
            } else {
                opsHtml = '<div style="color:#888;font-size:12px;text-align:center;padding:8px;">No data yet</div>';
            }

            panel.innerHTML = `
                <div class="sqlatte-panel-header">
                    <h3>📊 Token Usage</h3>
                    <button onclick="SQLatteAuthWidget.toggleStats()">✕</button>
                </div>
                <div class="sqlatte-stats-user-banner">
                    <span class="sqlatte-stats-user-icon">👤</span>
                    <span class="sqlatte-stats-username">${data.username}</span>
                </div>
                <div class="sqlatte-panel-list" style="padding: 12px; gap: 12px; overflow-y: auto;">

                    <div class="sqlatte-stats-section">
                        <div class="sqlatte-stats-section-title">Today (24h)</div>
                        <div class="sqlatte-stats-grid">
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${data.today.queries || 0}</div>
                                <div class="sqlatte-stats-card-label">Queries</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.today.total_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Tokens</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.today.input_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Input</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.today.output_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Output</div>
                            </div>
                        </div>
                    </div>

                    <div class="sqlatte-stats-section">
                        <div class="sqlatte-stats-section-title">This Week (7d)</div>
                        <div class="sqlatte-stats-grid">
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${data.week.queries || 0}</div>
                                <div class="sqlatte-stats-card-label">Queries</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.week.total_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Tokens</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.week.input_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Input</div>
                            </div>
                            <div class="sqlatte-stats-card">
                                <div class="sqlatte-stats-card-val">${fmt(data.week.output_tokens || 0)}</div>
                                <div class="sqlatte-stats-card-label">Output</div>
                            </div>
                        </div>
                    </div>

                    <div class="sqlatte-stats-section">
                        <div class="sqlatte-stats-section-title">This Week by Operation</div>
                        <div class="sqlatte-stats-ops">${opsHtml}</div>
                    </div>

                </div>
            `;
        } catch (e) {
            panel.innerHTML = `
                <div class="sqlatte-panel-header">
                    <h3>📊 Token Usage</h3>
                    <button onclick="SQLatteAuthWidget.toggleStats()">✕</button>
                </div>
                <div class="sqlatte-panel-empty" style="padding: 24px; text-align:center;">
                    <p style="color:#e74c3c;">Failed to load stats</p>
                </div>
            `;
        }
    }

    // ── API Token Panel ──────────────────────────────────────────────────────────

    function toggleTokenPanel() {
        isTokenPanelOpen = !isTokenPanelOpen;
        const panel = document.getElementById('sqlatte-auth-token-panel');
        if (!panel) return;

        if (isTokenPanelOpen) {
            if (isHistoryPanelOpen) toggleHistory();
            if (isFavoritesPanelOpen) toggleFavorites();
            if (isStatsPanelOpen) toggleStats();
            panel.style.display = 'flex';
            setTimeout(() => { panel.style.transform = 'translateX(0)'; }, 10);
            loadTokenList();
        } else {
            panel.style.transform = 'translateX(-100%)';
            setTimeout(() => { panel.style.display = 'none'; }, 300);
        }
    }

    async function loadTokenList() {
        const listEl = document.getElementById('sqlatte-token-list');
        if (!listEl) return;
        listEl.innerHTML = '<em style="color:#999;">Loading...</em>';

        try {
            const res = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/tokens`, {
                headers: { 'X-Session-ID': sessionId }
            });
            if (!res.ok) throw new Error('Failed');
            const data = await res.json();
            const tokens = data.tokens || [];

            if (tokens.length === 0) {
                listEl.innerHTML = '<div style="color:#999;font-size:12px;text-align:center;padding:8px;">No active tokens. Generate one above.</div>';
                return;
            }

            listEl.innerHTML = tokens.map(t => {
                const exp = t.expires_at ? new Date(t.expires_at).toLocaleString() : '—';
                const last = t.last_used_at ? new Date(t.last_used_at).toLocaleString() : 'never';
                return `
                <div style="padding:8px; border:1px solid #eee; border-radius:6px; margin-bottom:6px; font-size:11px;">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                        <strong style="color:#333;">${t.description || 'Token'}</strong>
                        <button onclick="SQLatteAuthWidget.revokeToken('${t.token}')"
                            style="padding:2px 6px; background:#e74c3c; color:#fff; border:none; border-radius:3px; cursor:pointer; font-size:10px;">
                            Revoke
                        </button>
                    </div>
                    <div style="color:#888; margin-top:3px;"><code style="font-size:10px;">${t.token_prefix}</code></div>
                    <div style="color:#aaa; margin-top:2px;">Expires: ${exp} · Last used: ${last}</div>
                </div>`;
            }).join('');
        } catch (e) {
            listEl.innerHTML = '<div style="color:#e74c3c;font-size:12px;">Failed to load tokens</div>';
        }
    }

    async function generateToken() {
        const desc = document.getElementById('sqlatte-token-desc')?.value.trim() || 'MCP Token';
        const ttl = parseInt(document.getElementById('sqlatte-token-ttl')?.value || '24');

        try {
            const res = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/token/generate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
                body: JSON.stringify({ description: desc, ttl_hours: ttl })
            });
            if (!res.ok) throw new Error(await res.text());
            const data = await res.json();

            const resultEl = document.getElementById('sqlatte-token-result');
            const valueEl  = document.getElementById('sqlatte-token-value');
            const snippetEl = document.getElementById('sqlatte-token-mcp-snippet');

            if (resultEl) resultEl.style.display = 'block';
            if (valueEl)  valueEl.textContent = data.token;
            if (snippetEl) {
                const base = AUTH_WIDGET_CONFIG.apiBase || window.location.origin;
                snippetEl.textContent = JSON.stringify({
                    mcpServers: { sqlatte: { url: `${base}/mcp/sse`, headers: { 'x-mcp-token': data.token } } }
                }, null, 2);
            }

            loadTokenList();
            showToast('✅ Token generated — copy it now!', 'success');
        } catch (e) {
            showToast('❌ Failed to generate token', 'error');
        }
    }

    function copyToken() {
        const val = document.getElementById('sqlatte-token-value')?.textContent;
        if (val) {
            navigator.clipboard.writeText(val).then(() => showToast('📋 Copied!', 'success'));
        }
    }

    async function revokeToken(token) {
        if (!confirm('Revoke this token?')) return;
        try {
            const res = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/auth/token/revoke`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Session-ID': sessionId },
                body: JSON.stringify({ token })
            });
            if (!res.ok) throw new Error();
            showToast('✅ Token revoked', 'success');
            loadTokenList();
        } catch (e) {
            showToast('❌ Failed to revoke token', 'error');
        }
    }
    // ── End API Token Panel ──────────────────────────────────────────────────────

    function useQuery(query) {
        const input = document.getElementById('sqlatte-auth-input');
        if (input) {
            input.value = query.question;
            input.focus();
        }

        // AUTO TABLE SELECTION - This is the key feature!
        if (query.tables && query.tables.length > 0) {
            const select = document.getElementById('sqlatte-auth-table-select');
            if (select) {
                Array.from(select.options).forEach(opt => {
                    opt.selected = query.tables.includes(opt.value);
                });
                handleTableChange();
            }
        }

        // Close panels
        if (isHistoryPanelOpen) toggleHistory();
        if (isFavoritesPanelOpen) toggleFavorites();

        showToast('📝 Query loaded - press Enter to run', 'info');
    }

    function rerunQuestion(question) {
        const input = document.getElementById('sqlatte-auth-input');
        if (input) {
            input.value = question;
            input.focus();
            // Auto-submit after a brief delay
            setTimeout(() => {
                sendMessage();
            }, 100);
        }
    }


    // ============================================
    // UTILITY FUNCTIONS
    // ============================================
    function copySQLAction(sqlId) {
        const sqlElement = document.getElementById(sqlId);
        if (!sqlElement) return;

        const rawSQL = sqlElement.getAttribute('data-raw-sql');
        if (rawSQL) {
            copyToClipboard(decodeHTMLEntities(rawSQL));
        }
    }

    function copyToClipboard(text) {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(text).then(() => {
                showToast('📋 Copied to clipboard!', 'success');
            });
        }
    }

    function exportToCSV(resultId) {
        const cached = window.sqlatteAuthResultsCache[resultId];
        if (!cached) return;

        const { columns, data } = cached;
        let csv = columns.join(',') + '\n';

        data.forEach(row => {
            csv += columns.map(col => {
                const val = row[col] ?? '';
                return `"${String(val).replace(/"/g, '""')}"`;
            }).join(',') + '\n';
        });

        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'sqlatte_export.csv';
        a.click();
        URL.revokeObjectURL(url);

        showToast('📥 CSV downloaded!', 'success');
    }

    /* OLD visualizeData - REMOVED
function visualizeData(resultId) {
        const cached = window.sqlatteAuthResultsCache[resultId];
        if (!cached) return;

        const { columns, data } = cached;
        const chartHTML = generateChart(columns, data);

        if (chartHTML) {
            addMessage('assistant', chartHTML);
        } else {
            showToast('📊 Could not generate chart for this data', 'error');
        }
    }

*/

    function markdownToHtml(text) {
        if (!text) return '';

        let html = text;

        // Code blocks (```code```)
        html = html.replace(/```(\w+)?\n([\s\S]*?)```/g, (match, lang, code) => {
            return `<pre class="sqlatte-code-block"><code class="language-${lang || 'text'}">${escapeHtml(code.trim())}</code></pre>`;
        });

        // Inline code (`code`)
        html = html.replace(/`([^`]+)`/g, '<code class="sqlatte-inline-code">$1</code>');

        // Bold (**text** or __text__)
        html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');

        // Italic (*text* or _text_)
        html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
        html = html.replace(/_(.+?)_/g, '<em>$1</em>');

        // Links [text](url)
        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" class="sqlatte-link">$1</a>');

        // Headings (### text)
        html = html.replace(/^### (.+)$/gm, '<h3 class="sqlatte-h3">$1</h3>');
        html = html.replace(/^## (.+)$/gm, '<h2 class="sqlatte-h2">$1</h2>');
        html = html.replace(/^# (.+)$/gm, '<h1 class="sqlatte-h1">$1</h1>');

        // Unordered lists (- item or * item)
        html = html.replace(/^\s*[-*]\s+(.+)$/gm, '<li class="sqlatte-li">$1</li>');
        html = html.replace(/(<li class="sqlatte-li">.*<\/li>\n?)+/g, '<ul class="sqlatte-ul">$&</ul>');

        // Ordered lists (1. item)
        html = html.replace(/^\s*\d+\.\s+(.+)$/gm, '<li class="sqlatte-li">$1</li>');

        // Blockquotes (> text)
        html = html.replace(/^>\s+(.+)$/gm, '<blockquote class="sqlatte-blockquote">$1</blockquote>');

        // Line breaks (double newline = paragraph)
        html = html.split('\n\n').map(para => {
            // Skip if already wrapped in HTML tag
            if (para.trim().startsWith('<')) return para;
            return `<p class="sqlatte-paragraph">${para.replace(/\n/g, '<br>')}</p>`;
        }).join('\n');

        return html;
    }

    // Enhanced escapeHtml to handle special characters better
    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function decodeHTMLEntities(text) {
        const textarea = document.createElement('textarea');
        textarea.innerHTML = text;
        return textarea.value;
    }

    function showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `sqlatte-toast sqlatte-toast-${type}`;
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(() => toast.classList.add('sqlatte-toast-show'), 10);
        setTimeout(() => {
            toast.classList.remove('sqlatte-toast-show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    function showError(element, message) {
        if (element) {
            element.textContent = message;
            element.style.display = 'block';
            setTimeout(() => element.style.display = 'none', 5000);
        }
    }

    // ============================================
    // MODAL CONTROLS
    // ============================================
    async function openLoginModal() {
        const modal = document.getElementById('sqlatte-auth-login-modal');
        if (!modal) return;

        // Her açılışta body'yi loading yap
        const body = document.getElementById('sqlatte-auth-login-body');
        if (body) {
            body.innerHTML = '<div class="sqlatte-auth-loading">Loading configuration...</div>';
        }

        modal.classList.add('sqlatte-auth-modal-open');

        const badge = document.querySelector('.sqlatte-badge-btn');
        if (badge) badge.style.display = 'none';

        // Config'i her seferinde taze yükle, sonra formu render et
        await loadServerConfig();
        renderLoginForm();
    }

    function closeLoginModal() {
        const modal = document.getElementById('sqlatte-auth-login-modal');
        if (modal) modal.classList.remove('sqlatte-auth-modal-open');
        const badge = document.querySelector('.sqlatte-badge-btn');
        if (badge) badge.style.display = 'flex';
    }

    function openChatModal() {
        const modal = document.getElementById('sqlatte-auth-chat-modal');
        if (modal) {
            const userBadge = document.getElementById('sqlatte-auth-user-badge');
            if (userBadge && userInfo) {
                userBadge.textContent = `👤 ${userInfo.username}`;
            }
            modal.classList.add('sqlatte-auth-modal-open');
            isModalOpen = true;
            const badge = document.querySelector('.sqlatte-badge-btn');
            if (badge) badge.style.display = 'none';
            setTimeout(() => {
                const input = document.getElementById('sqlatte-auth-input');
                if (input) input.focus();
            }, 300);
        }
    }

    function closeChatModal() {
        const modal = document.getElementById('sqlatte-auth-chat-modal');
        if (modal) {
            modal.classList.remove('sqlatte-auth-modal-open');
            isModalOpen = false;
        }
        // Show badge again when modal closes
        const badge = document.querySelector('.sqlatte-badge-btn');
        if (badge) badge.style.display = 'flex';
    }

    function toggleWidget() {
        if (isAuthenticated) {
            if (isModalOpen) {
                closeChatModal();
            } else {
                openChatModal();
            }
        } else {
            openLoginModal();
        }
    }

    // ============================================
    // WIDGET INITIALIZATION
    // ============================================
    function createWidget() {
        if (document.getElementById('sqlatte-auth-widget')) return;

        const widget = document.createElement('div');
        widget.id = 'sqlatte-auth-widget';
        widget.className = 'sqlatte-widget sqlatte-widget-' + AUTH_WIDGET_CONFIG.position;

        const badge = document.createElement('button');
        badge.className = 'sqlatte-badge-btn';
        badge.title = 'SQLatte Auth';
        badge.onclick = toggleWidget;

        badge.innerHTML = `
            <svg width="32" height="32" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
                <defs>
                    <linearGradient id="sqlatte-auth-cup" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" style="stop-color:#A67C52;stop-opacity:1" />
                        <stop offset="100%" style="stop-color:#8B6F47;stop-opacity:1" />
                    </linearGradient>
                </defs>
                <path d="M 60 70 L 68 145 Q 68 152 75 152 L 125 152 Q 132 152 132 145 L 140 70 Z"
                      fill="url(#sqlatte-auth-cup)"/>
                <ellipse cx="100" cy="70" rx="40" ry="9" fill="#D4A574"/>
            </svg>
            <span class="sqlatte-badge-pulse"></span>
        `;

        widget.appendChild(badge);
        document.body.appendChild(widget);

        const loginModal = createLoginModal();
        const chatModal = createChatModal();
        document.body.appendChild(loginModal);
        document.body.appendChild(chatModal);

        injectStyles();
        loadHistory();
        //loadFavorites();

        setTimeout(() => widget.classList.add('sqlatte-widget-visible'), 500);

        // Check for existing session
        const hasSession = loadSession();
        if (hasSession) {
            validateSession().then(valid => {
                if (valid) {
                    console.log('✅ Session restored');
                    loadTablesAuth();
                    loadFavorites(); // ✅ Session varsa favorites'i DB'den yükle
                } else {
                    console.log('❌ Session expired');
                    clearSession();
                }
            });
        }

        // Load Chart.js for visualizations
        if (!window.Chart) {
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
            document.head.appendChild(script);
        }
    }

    // ============================================
    // STYLES
    // ============================================
    function injectStyles() {
        if (document.getElementById('sqlatte-auth-widget-styles')) return;

        const style = document.createElement('style');
        style.id = 'sqlatte-auth-widget-styles';
        style.textContent = `
/* SQLatte Auth Widget - Full Featured */

.sqlatte-widget {
    position: fixed;
    z-index: 999999;
    opacity: 0;
    transform: translateY(20px);
    transition: all 0.3s;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.sqlatte-widget.sqlatte-widget-visible { opacity: 1; transform: translateY(0); }
.sqlatte-widget.sqlatte-widget-bottom-right { bottom: 20px; right: 20px; }
.sqlatte-widget.sqlatte-widget-bottom-left { bottom: 20px; left: 20px; }

.sqlatte-badge-btn {
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    border: none;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.3s;
    position: relative;
}

.sqlatte-badge-btn:hover { transform: translateY(-4px) scale(1.05); }

.sqlatte-badge-pulse {
    position: absolute;
    top: -2px;
    right: -2px;
    width: 16px;
    height: 16px;
    background: #4ade80;
    border-radius: 50%;
    border: 3px solid #1a1a1a;
    animation: sqlatte-pulse 2s infinite;
}

@keyframes sqlatte-pulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.2); opacity: 0.8; }
}

/* Modals */
.sqlatte-auth-modal {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.8);
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.3s;
    z-index: 999999;
    backdrop-filter: blur(4px);
}

.sqlatte-auth-modal.sqlatte-auth-modal-open { opacity: 1; pointer-events: all; }

.sqlatte-auth-modal-content,
.sqlatte-modal-content {
    background: #1a1a1a;
    border-radius: 12px;
    border: 1px solid #333;
    width: 90%;
    max-width: 500px;
    max-height: 90vh;
    display: flex;
    flex-direction: column;
}

.sqlatte-modal-content { max-width: 650px; height: 650px; }
.sqlatte-modal-fullscreen {
    width: 100vw !important;
    height: 100vh !important;
    max-width: 100vw !important;
    max-height: 100vh !important;
    border-radius: 0 !important;
}
/* ============================================ */
/* AUTH MODAL - COMPLETE STYLES */
/* ============================================ */

/* Header */
.sqlatte-modal-header {
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    padding: 14px 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.sqlatte-modal-title {
    display: flex;
    align-items: center;
    gap: 12px;
    color: white;
    font-weight: 600;
    font-size: 16px;
}

.sqlatte-user-badge {
    padding: 4px 12px;
    background: rgba(0, 0, 0, 0.3);
    border-radius: 12px;
    font-size: 13px;
    font-weight: 500;
    color: #fff;
    margin-left: auto;
}

.sqlatte-modal-actions {
    display: flex;
    gap: 6px;
    align-items: center;
}

.sqlatte-modal-btn {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.15);
    border: none;
    color: white;
    font-size: 16px;
    cursor: pointer;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
}

.sqlatte-modal-btn:hover {
    background: rgba(255, 255, 255, 0.25);
    transform: translateY(-1px);
}

.sqlatte-modal-close {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.15);
    border: none;
    color: white;
    font-size: 20px;
    cursor: pointer;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
}

.sqlatte-modal-close:hover {
    background: rgba(255, 77, 77, 0.8);
}

/* Toolbar Extended */
.sqlatte-modal-toolbar-extended {
    padding: 12px 16px;
    background: #1a1a1a;
    border-bottom: 1px solid #333;
    display: flex;
    flex-direction: column;
    gap: 10px;
}

/* Search Input */
.sqlatte-toolbar-search {
    display: flex;
}

.sqlatte-toolbar-search input {
    flex: 1;
    padding: 8px 12px;
    background: #0a0a0a;
    border: 1px solid #333;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 13px;
    font-family: inherit;
}

.sqlatte-toolbar-search input:focus {
    outline: none;
    border-color: #D4A574;
    box-shadow: 0 0 0 2px rgba(212, 165, 116, 0.2);
}

.sqlatte-toolbar-search input::placeholder {
    color: #666;
}

/* Tables Dropdown */
.sqlatte-toolbar-tables {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
}

.sqlatte-toolbar-tables label {
    font-size: 12px;
    color: #D4A574;
    font-weight: 600;
    white-space: nowrap;
}

.sqlatte-toolbar-tables select {
    flex: 1;
    min-width: 250px;
    max-height: 120px;
    padding: 8px 12px;
    background: #0a0a0a;
    border: 1px solid #333;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 12px;
    cursor: pointer;
    font-family: inherit;
}

.sqlatte-toolbar-tables select:focus {
    outline: none;
    border-color: #D4A574;
    box-shadow: 0 0 0 2px rgba(212, 165, 116, 0.2);
}

.sqlatte-toolbar-tables select option {
    padding: 6px;
    background: #0a0a0a;
    color: #e0e0e0;
}

.sqlatte-toolbar-tables select option:checked {
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    color: white;
}

.sqlatte-toolbar-tables small {
    font-size: 10px;
    color: #666;
    font-style: italic;
}

/* Slide Panel */
.sqlatte-slide-panel {
    position: absolute;
    top: 0;
    left: 0;
    width: 300px;
    max-width: 80%;
    height: 100%;
    background: #1a1a1a;
    border-right: 2px solid #333;
    transform: translateX(-100%);
    transition: transform 0.3s ease;
    z-index: 10;
    display: flex;
    flex-direction: column;
    box-shadow: 4px 0 12px rgba(0, 0, 0, 0.5);
    overflow: hidden;
}

.sqlatte-panel-header {
    padding: 14px 16px;
    background: #252525;
    border-bottom: 2px solid #333;
    display: flex;
    justify-content: space-between;
    align-items: center;
}

.sqlatte-panel-header h3 {
    margin: 0;
    font-size: 14px;
    color: #D4A574;
    font-weight: 600;
}

.sqlatte-panel-header button {
    background: transparent;
    border: 1px solid #444;
    border-radius: 4px;
    color: #e0e0e0;
    font-size: 14px;
    cursor: pointer;
    padding: 4px 8px;
    transition: all 0.2s;
}

.sqlatte-panel-header button:hover {
    background: #333;
    border-color: #D4A574;
}

.sqlatte-panel-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
}

.sqlatte-panel-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px 20px;
    color: #666;
    text-align: center;
}

.sqlatte-history-item {
    padding: 12px;
    margin-bottom: 8px;
    background: #252525;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.2s;
    border-left: 3px solid #D4A574;
    position: relative;
}

.sqlatte-history-item:hover {
    background: #2a2a2a;
    transform: translateX(4px);
}

.sqlatte-history-question {
    font-size: 12px;
    color: #e0e0e0;
    margin-bottom: 6px;
    line-height: 1.4;
}

.sqlatte-history-time {
    font-size: 10px;
    color: #666;
}

/* Stats Panel */
.sqlatte-stats-user-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    background: #1a1a1a;
    border-bottom: 1px solid #2a2a2a;
}
.sqlatte-stats-user-icon {
    font-size: 16px;
}
.sqlatte-stats-username {
    font-size: 13px;
    font-weight: 600;
    color: #D4A574;
    letter-spacing: 0.3px;
}
.sqlatte-stats-section {
    margin-bottom: 16px;
}
.sqlatte-stats-section-title {
    font-size: 11px;
    font-weight: 600;
    color: #D4A574;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-bottom: 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid #2a2a2a;
}
.sqlatte-stats-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
}
.sqlatte-stats-card {
    background: #252525;
    border-radius: 6px;
    padding: 10px 8px;
    text-align: center;
    border-left: 3px solid #D4A574;
}
.sqlatte-stats-card-val {
    font-size: 18px;
    font-weight: 700;
    color: #D4A574;
    line-height: 1.2;
}
.sqlatte-stats-card-label {
    font-size: 10px;
    color: #888;
    margin-top: 3px;
    text-transform: uppercase;
    letter-spacing: 0.3px;
}
.sqlatte-stats-ops {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.sqlatte-stats-op-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: #252525;
    border-radius: 6px;
    font-size: 12px;
}
.sqlatte-stats-op-label {
    flex: 1;
    color: #e0e0e0;
}
.sqlatte-stats-op-val {
    color: #D4A574;
    font-weight: 600;
}
.sqlatte-stats-op-calls {
    color: #666;
    font-size: 10px;
    min-width: 45px;
    text-align: right;
}

.sqlatte-token-panel-inner {
    padding: 16px;
    color: #222;
    background: #fafafa;
    height: 100%;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
}

/* Modal Body */
.sqlatte-modal-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: #0f0f0f;
    position: relative; /* FIX: Panel'lerin düzgün konumlanması için */
}



/* Chat Area */
.sqlatte-chat-area {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.sqlatte-chat-area::-webkit-scrollbar {
    width: 6px;
}

.sqlatte-chat-area::-webkit-scrollbar-track {
    background: #1a1a1a;
}

.sqlatte-chat-area::-webkit-scrollbar-thumb {
    background: #333;
    border-radius: 3px;
}

/* Empty State */
.sqlatte-empty-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    color: #666;
    text-align: center;
    padding: 40px 20px;
}

.sqlatte-empty-state svg {
    margin-bottom: 16px;
}

.sqlatte-empty-state h3 {
    font-size: 18px;
    margin-bottom: 8px;
    color: #e0e0e0;
}

.sqlatte-empty-state p {
    font-size: 14px;
    color: #888;
    margin: 4px 0;
}

.sqlatte-empty-state .text-xs {
    font-size: 12px;
    color: #666;
}

/* Input Container */
.sqlatte-input-container {
    padding: 16px;
    background: #0a0a0a;
    border-top: 1px solid #333;
    display: flex;
    gap: 12px;
    align-items: flex-end;
}

.sqlatte-input-container textarea {
    flex: 1;
    padding: 10px 14px;
    background: #000;
    border: 1px solid #333;
    border-radius: 8px;
    color: white;
    font-size: 14px;
    font-family: inherit;
    resize: none;
    min-height: 44px;
    max-height: 120px;
}

.sqlatte-input-container textarea:focus {
    outline: none;
    border-color: #D4A574;
    box-shadow: 0 0 0 2px rgba(212, 165, 116, 0.2);
}

.sqlatte-input-container button {
    padding: 10px 24px;
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    border: none;
    border-radius: 8px;
    color: white;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
    white-space: nowrap;
    min-height: 44px;
}

.sqlatte-input-container button:hover {
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(212, 165, 116, 0.3);
}

.sqlatte-input-container button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    transform: none;
}
/* Headers */
.sqlatte-auth-header {
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    padding: 16px 20px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 12px 12px 0 0;
}

.sqlatte-auth-header h2 { margin: 0; color: white; font-size: 18px; }
.sqlatte-modal-title { display: flex; align-items: center; gap: 10px; color: white; font-weight: 600; }
.sqlatte-auth-user-badge {
    background: rgba(255, 255, 255, 0.2);
    padding: 4px 10px;
    border-radius: 12px;
    font-size: 12px;
}

.sqlatte-auth-close,
.sqlatte-modal-btn {
    width: 28px;
    height: 28px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.1);
    border: none;
    color: white;
    font-size: 16px;
    cursor: pointer;
    transition: all 0.2s;
}

.sqlatte-modal-btn-labeled {
    width: auto;
    min-width: 95px;
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    background: rgba(212, 165, 116, 0.15);
    border: 1px solid rgba(212, 165, 116, 0.3);
}

.sqlatte-modal-btn-labeled:hover {
    background: rgba(212, 165, 116, 0.25);
    border-color: rgba(212, 165, 116, 0.5);
    transform: translateY(-1px);
}

.sqlatte-auth-close:hover,
.sqlatte-modal-btn:hover { background: rgba(255, 255, 255, 0.2); }

/* Forms */
.sqlatte-auth-body {
    padding: 24px;
    overflow-y: auto;
    flex: 1;
}

.sqlatte-form-group {
    margin-bottom: 16px;
}

.sqlatte-form-group label {
    display: block;
    margin-bottom: 6px;
    color: #e0e0e0;
    font-size: 13px;
    font-weight: 600;
}

.sqlatte-form-group input,
.sqlatte-form-group select {
    width: 100%;
    padding: 10px 12px;
    background: #000;
    border: 1px solid #333;
    border-radius: 6px;
    color: white;
    font-size: 14px;
    font-family: inherit;
}

.sqlatte-form-group input:focus,
.sqlatte-form-group select:focus {
    outline: none;
    border-color: #D4A574;
}

.sqlatte-form-actions {
    margin-top: 24px;
}

.sqlatte-btn {
    padding: 10px 20px;
    border: none;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
}

.sqlatte-btn-primary {
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    color: white;
    width: 100%;
}

.sqlatte-btn-primary:hover { transform: translateY(-1px); }

.sqlatte-auth-info {
    margin-top: 20px;
    padding: 12px;
    background: rgba(212, 165, 116, 0.1);
    border-left: 3px solid #D4A574;
    border-radius: 4px;
    font-size: 12px;
    color: #a0a0a0;
    line-height: 1.6;
}

.sqlatte-error {
    color: #f87171;
    font-size: 12px;
    padding: 10px;
    background: rgba(248, 113, 113, 0.1);
    border-left: 3px solid #f87171;
    border-radius: 4px;
    margin-top: 12px;
}

.sqlatte-security-warning {
    color: #f59e0b;
    font-size: 12px;
    margin: 8px 0;
    padding: 12px 14px;
    background: rgba(245, 158, 11, 0.1);
    border-left: 3px solid #f59e0b;
    border-radius: 4px;
    line-height: 1.6;
}

.sqlatte-warning-sql {
    margin-top: 8px;
    padding: 8px;
    background: rgba(0, 0, 0, 0.25);
    border-radius: 4px;
    font-size: 11px;
    font-family: monospace;
    white-space: pre-wrap;
    word-break: break-all;
    color: #fbbf24;
}
/* History Panel */
.history-panel {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 320px;
    background: #1a1a1a;
    border-left: 2px solid #333;
    display: flex;
    flex-direction: column;
    z-index: 10;
    transition: transform 0.3s;
}

.history-header {
    padding: 16px;
    background: #252525;
    border-bottom: 2px solid #333;
    display: flex;
    justify-content: space-between;
    align-items: center;
}

.history-header h3 {
    margin: 0;
    font-size: 14px;
    color: #D4A574;
}

.history-header button {
    background: transparent;
    border: none;
    color: #888;
    font-size: 20px;
    cursor: pointer;
}

.history-content {
    flex: 1;
    overflow-y: auto;
    padding: 12px;
}

.history-item {
    padding: 10px;
    margin-bottom: 10px;
    background: #252525;
    border-radius: 6px;
    font-size: 12px;
    border-left: 3px solid #D4A574;
}

.history-item.user {
    border-left-color: #667eea;
}

.history-item-role {
    font-weight: 600;
    margin-bottom: 4px;
    color: #D4A574;
}

.history-item-content {
    color: #e0e0e0;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
}

.history-item-time {
    margin-top: 6px;
    font-size: 10px;
    color: #666;
}

.icon-btn {
    background: transparent;
    border: 1px solid #444;
    color: #e0e0e0;
    padding: 6px 10px;
    border-radius: 6px;
    cursor: pointer;
    font-size: 14px;
    transition: all 0.2s;
}

.icon-btn:hover {
    background: #333;
    border-color: #D4A574;
}
/* Table Selection */
.sqlatte-table-select-container {
    padding: 12px 16px;
    background: #0a0a0a;
    border-bottom: 1px solid #333;
}

.sqlatte-table-select {
    width: 100%;
    padding: 8px;
    background: #000;
    border: 1px solid #333;
    border-radius: 6px;
    color: white;
    font-size: 12px;
    max-height: 120px;
}

/* History & Favorites */
.sqlatte-history-buttons {
    padding: 8px 16px;
    background: #0a0a0a;
    border-bottom: 1px solid #333;
    display: flex;
    gap: 8px;
}

.sqlatte-history-btn,
.sqlatte-favorites-btn {
    padding: 6px 12px;
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.2s;
}

.sqlatte-history-btn:hover,
.sqlatte-favorites-btn:hover {
    background: #252525;
    border-color: #D4A574;
}

.sqlatte-panel {
    max-height: 200px;
    overflow-y: auto;
    background: #0a0a0a;
    border-bottom: 1px solid #333;
}

.sqlatte-panel-header {
    padding: 12px 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #333;
}

.sqlatte-panel-header h3 {
    margin: 0;
    font-size: 13px;
    color: #D4A574;
}

.sqlatte-panel-header button {
    padding: 4px 10px;
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 4px;
    color: #e0e0e0;
    font-size: 11px;
    cursor: pointer;
}

.sqlatte-history-item {
    padding: 10px 16px;
    border-bottom: 1px solid #1a1a1a;
    cursor: pointer;
    transition: background 0.2s;
}

.sqlatte-history-item:hover { background: #1a1a1a; }

.sqlatte-history-question {
    font-size: 12px;
    color: #e0e0e0;
    margin-bottom: 4px;
}

.sqlatte-history-time {
    font-size: 10px;
    color: #666;
}

/* Chat Area */
.sqlatte-chat-area {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    background: #000;
}

.sqlatte-empty-state {
    text-align: center;
    padding: 40px 20px;
    color: #666;
}

.sqlatte-empty-icon { font-size: 48px; margin-bottom: 16px; }
.sqlatte-empty-title { font-size: 18px; font-weight: 600; margin-bottom: 8px; }
.sqlatte-empty-text { font-size: 14px; }

.sqlatte-message {
    display: flex;
    gap: 12px;
    margin-bottom: 16px;
}

.sqlatte-message-avatar {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: #1a1a1a;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-size: 16px;
}

.sqlatte-message-content {
    background: #1a1a1a;
    padding: 12px;
    border-radius: 8px;
    font-size: 14px;
    line-height: 1.6;
    color: #e0e0e0;
    word-wrap: break-word;
}

.sqlatte-message-content p:last-child {
    margin-bottom: 0;
}

.sqlatte-message-content code {
    word-break: break-all;
}


.sqlatte-message-user .sqlatte-message-content {
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
}
/* ============================================ */
/* MARKDOWN FORMATTING STYLES */
/* ============================================ */

/* Paragraphs */
.sqlatte-paragraph {
    margin: 0 0 12px 0;
    line-height: 1.6;
    color: #e0e0e0;
}

/* Headings */
.sqlatte-h1 {
    font-size: 20px;
    font-weight: 700;
    color: #D4A574;
    margin: 16px 0 12px 0;
    border-bottom: 2px solid #333;
    padding-bottom: 8px;
}

.sqlatte-h2 {
    font-size: 18px;
    font-weight: 600;
    color: #D4A574;
    margin: 14px 0 10px 0;
}

.sqlatte-h3 {
    font-size: 16px;
    font-weight: 600;
    color: #A67C52;
    margin: 12px 0 8px 0;
}

/* Bold & Italic */
strong {
    color: #D4A574;
    font-weight: 600;
}

em {
    color: #A67C52;
    font-style: italic;
}

/* Inline Code */
.sqlatte-inline-code {
    background: #252525;
    color: #66d9ef;
    padding: 2px 6px;
    border-radius: 3px;
    font-family: 'Courier New', monospace;
    font-size: 13px;
    border: 1px solid #333;
}

/* Code Blocks */
.sqlatte-code-block {
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 6px;
    padding: 12px;
    margin: 12px 0;
    overflow-x: auto;
    font-family: 'Courier New', monospace;
    font-size: 13px;
    line-height: 1.5;
}

.sqlatte-code-block code {
    color: #e0e0e0;
}

/* Lists */
.sqlatte-ul {
    margin: 8px 0 12px 20px;
    padding: 0;
    color: #e0e0e0;
}

.sqlatte-li {
    margin: 4px 0;
    line-height: 1.5;
}

.sqlatte-ul .sqlatte-li::marker {
    color: #D4A574;
}

/* Links */
.sqlatte-link {
    color: #4a9eff;
    text-decoration: none;
    border-bottom: 1px solid transparent;
    transition: all 0.2s;
}

.sqlatte-link:hover {
    color: #6bb3ff;
    border-bottom-color: #4a9eff;
}

/* Blockquotes */
.sqlatte-blockquote {
    border-left: 3px solid #D4A574;
    padding-left: 12px;
    margin: 12px 0;
    color: #a0a0a0;
    font-style: italic;
    background: rgba(212, 165, 116, 0.05);
    padding: 8px 12px;
    border-radius: 0 4px 4px 0;
}
/* SQL Code Highlighting */
.sqlatte-sql-container {
    background: #000;
    border-radius: 8px;
    margin: 12px 0;
    border: 1px solid #1a1a1a;
    overflow: hidden;
}

.sqlatte-sql-toolbar {
    background: #1a1a1a;
    padding: 10px 14px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #333;
}

.sqlatte-sql-label {
    font-size: 12px;
    font-weight: 600;
    color: #D4A574;
}

.sqlatte-sql-actions {
    display: flex;
    gap: 8px;
}

.sqlatte-sql-toolbar button {
    padding: 6px 12px;
    background: #333;
    border: 1px solid #444;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.2s;
}

.sqlatte-sql-toolbar button:hover {
    background: #3d3d3d;
    border-color: #D4A574;
}

.sqlatte-sql-code {
    max-height: 350px;
    overflow: auto;
    background: #000;
}

.sqlatte-sql-code pre {
    margin: 0;
    padding: 14px 16px;
    font-family: 'Courier New', monospace;
    font-size: 12px;
    line-height: 1.7;
    color: #e0e0e0;
}

.sql-keyword { color: #66d9ef; font-weight: bold; }
.sql-function { color: #fd971f; font-weight: 600; }
.sql-string { color: #a6e22e; }
.sql-number { color: #ae81ff; }
.sql-comment { color: #75715e; font-style: italic; opacity: 0.8; }

/* Confirm-before-execute prompt */
.sqlatte-confirm-execute {
    margin: 10px 0;
    padding: 12px 14px;
    background: rgba(212, 165, 116, 0.08);
    border: 1px solid rgba(212, 165, 116, 0.3);
    border-radius: 8px;
}

.sqlatte-confirm-text {
    margin: 0 0 10px 0;
    font-size: 12px;
    color: #d4d4d4;
}

.sqlatte-cost-estimate {
    color: #D4A574;
    font-weight: 600;
}

.sqlatte-confirm-actions {
    display: flex;
    gap: 8px;
}

.sqlatte-confirm-yes, .sqlatte-confirm-no {
    padding: 6px 12px;
    border: none;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.3s ease;
}

.sqlatte-confirm-yes {
    background: linear-gradient(135deg, #10b981 0%, #059669 100%);
    color: white;
}

.sqlatte-confirm-no {
    background: #333;
    color: #d4d4d4;
}

.sqlatte-confirm-yes:hover, .sqlatte-confirm-no:hover {
    transform: translateY(-1px);
    filter: brightness(1.1);
}

/* Tables */
.sqlatte-table-actions {
    margin: 12px 0;
    display: flex;
    gap: 8px;
}

.sqlatte-table-actions button {
    padding: 6px 12px;
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 6px;
    color: #e0e0e0;
    font-size: 11px;
    cursor: pointer;
    transition: all 0.2s;
}

.sqlatte-table-actions button:hover {
    background: #252525;
    border-color: #D4A574;
}

.sqlatte-table-wrapper {
    max-height: 400px;
    overflow: auto;
    border-radius: 8px;
    border: 1px solid #333;
}

.sqlatte-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
}

.sqlatte-table th {
    position: sticky;
    top: 0;
    background: #1a1a1a;
    color: #D4A574;
    padding: 10px;
    text-align: left;
    font-weight: 600;
    border-bottom: 2px solid #333;
}

.sqlatte-table td {
    padding: 8px 10px;
    border-bottom: 1px solid #1a1a1a;
    color: #e0e0e0;
}

.sqlatte-table tr:hover td { background: #1a1a1a; }

/* Charts */
.sqlatte-chart-container {
    margin: 16px 0;
    padding: 20px;
    background: #1a1a1a;
    border-radius: 8px;
    height: 300px;
}

/* Input */
.sqlatte-input-container {
    padding: 16px;
    background: #0a0a0a;
    border-top: 1px solid #333;
    display: flex;
    gap: 12px;
    align-items: flex-end;
}

.sqlatte-input-container textarea {
    flex: 1;
    padding: 10px 12px;
    background: #000;
    border: 1px solid #333;
    border-radius: 8px;
    color: white;
    font-size: 13px;
    font-family: inherit;
    resize: none;
    min-height: 40px;
    max-height: 120px;
}

.sqlatte-input-container textarea:focus {
    outline: none;
    border-color: #D4A574;
}

.sqlatte-input-container button {
    padding: 10px 20px;
    background: linear-gradient(135deg, #8B6F47 0%, #A67C52 100%);
    border: none;
    border-radius: 8px;
    color: white;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s;
    white-space: nowrap;
}

.sqlatte-input-container button:hover { transform: translateY(-1px); }
.sqlatte-input-container button:disabled { opacity: 0.5; cursor: not-allowed; }

/* Toast */
.sqlatte-toast {
    position: fixed;
    top: 80px;
    right: 20px;
    padding: 12px 20px;
    background: #1a1a1a;
    color: white;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    font-size: 13px;
    opacity: 0;
    transform: translateX(100px);
    transition: all 0.3s;
    z-index: 999999999;
}

.sqlatte-toast.sqlatte-toast-show { opacity: 1; transform: translateX(0); }
.sqlatte-toast.sqlatte-toast-success { background: linear-gradient(135deg, #10b981 0%, #059669 100%); }
.sqlatte-toast.sqlatte-toast-info { background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); }
.sqlatte-toast.sqlatte-toast-error { background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); }

/* Loading */
.sqlatte-loading,
.sqlatte-auth-loading {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid rgba(255, 255, 255, 0.3);
    border-top-color: white;
    border-radius: 50%;
    animation: sqlatte-spin 0.8s linear infinite;
}

@keyframes sqlatte-spin {
    to { transform: rotate(360deg); }
}

.sqlatte-explanation {
    color: #a0a0a0;
    font-size: 12px;
    margin: 8px 0;
    padding: 10px;
    background: rgba(212, 165, 116, 0.1);
    border-left: 3px solid #D4A574;
    border-radius: 4px;
}

/* FULLSCREEN FIX */
.sqlatte-modal-content.sqlatte-modal-fullscreen {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: 100vw !important;
    max-height: 100vh !important;
    border-radius: 0 !important;
    margin: 0 !important;
    transform: none !important;
}

.sqlatte-auth-modal.sqlatte-auth-modal-open .sqlatte-modal-content.sqlatte-modal-fullscreen {
    transform: none !important;
}

/* FULLSCREEN FIX - CRITICAL */
.sqlatte-modal-content.sqlatte-modal-fullscreen,
.sqlatte-auth-modal.sqlatte-auth-modal-open .sqlatte-modal-content {
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    width: 100vw !important;
    height: 100vh !important;
    max-width: 100vw !important;
    max-height: 100vh !important;
    border-radius: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    transform: none !important;
    z-index: 99999 !important;
}

.sqlatte-auth-modal {
    z-index: 99999 !important;
}

.sqlatte-chart-config-modal,
.sqlatte-chart-display-modal {
    z-index: 999999 !important;
}

        .sqlatte-auth-modal.sqlatte-auth-modal-open ~ .sqlatte-widget .sqlatte-badge-btn {
            display: none !important;
        }
                `;

        document.head.appendChild(style);
    }


    function init() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', createWidget);
        } else {
            createWidget();
        }
    }

    init();

    // ============================================
    // PUBLIC API
    // ============================================
    window.SQLatteAuthWidget = {
        // Auth
        handleLogin: handleLogin,
        logout: logout,

        // Modals
        openLoginModal: openLoginModal,
        closeLoginModal: closeLoginModal,
        openChatModal: openChatModal,
        closeChatModal: closeChatModal,
        toggleHistory: toggleConversationHistory,
        clearConversation: clearConversation,
        loadHistory: loadConversationHistory,
        onCatalogChange: onCatalogChange,

        // Chat
        sendMessage: sendMessage,
        handleTableChange: handleTableChange,
        filterTables: filterTables,
        clearConversation: clearConversation,
        filterTables: filterTables,
        toggleHistory: toggleHistory,
        toggleFavorites: toggleFavorites,
        toggleStats: toggleStats,
        toggleTokenPanel: toggleTokenPanel,
        generateToken: generateToken,
        copyToken: copyToken,
        revokeToken: revokeToken,
        clearHistory: clearHistory,
        removeFavorite: removeFavorite,
        rerunQuestion: rerunQuestion,
        useQuery: useQuery,

        // Utilities
        copySQLAction: copySQLAction,
        confirmExecute: confirmExecute,
        executeSQL: (sql) => {
            const input = document.getElementById('sqlatte-auth-input');
            if (input) {
                input.value = sql;
                sendMessage();
            }
        },
        exportToCSV: exportToCSV,
        handleChartClick: handleChartClick,
        addToFavorites: async (queryId) => {
            // History'den item bul
            const stored = localStorage.getItem(getHistoryKey());
            let historyItem = null;
            if (stored) {
                try {
                    const hist = JSON.parse(stored);
                    historyItem = hist.find(item => item.id === queryId);
                } catch(e) {}
            }

            if (!historyItem) {
                showToast('❌ Query not found in history', 'error');
                return;
            }

            // Zaten favorilerde mi?
            const exists = favorites.some(fav => fav.id === queryId);
            if (exists) {
                showToast('⚠️ Already in favorites', 'info');
                return;
            }

            if (!sessionId) {
                // Session yoksa sadece localStorage
                const favoriteItem = {
                    id: queryId,
                    question: historyItem.question,
                    sql: historyItem.sql,
                    tables: historyItem.tables || [],
                    timestamp: new Date().toISOString()
                };
                favorites.push(favoriteItem);
                localStorage.setItem(getFavoritesKey(), JSON.stringify(favorites));
                showToast('⭐ Added to favorites', 'success');
                if (isFavoritesPanelOpen) renderFavoritesPanel();
                return;
            }

            try {
                const response = await fetch(`${AUTH_WIDGET_CONFIG.apiBase}/favorites`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Session-ID': sessionId
                    },
                    body: JSON.stringify({
                        question: historyItem.question,
                        sql: historyItem.sql,
                        tables: historyItem.tables || [],
                        favorite_name: historyItem.question
                    })
                });

                if (response.ok) {
                    const result = await response.json();
                    // DB'den dönen kaydı kullan (gerçek ID ile)
                    const savedFav = result.favorite || {
                        id: queryId,
                        question: historyItem.question,
                        sql: historyItem.sql,
                        timestamp: new Date().toISOString()
                    };
                    favorites.push(savedFav);
                    localStorage.setItem(getFavoritesKey(), JSON.stringify(favorites));
                    showToast('⭐ Added to favorites', 'success');
                    if (isFavoritesPanelOpen) renderFavoritesPanel();
                } else {
                    throw new Error('API error');
                }
            } catch(e) {
                console.error('addToFavorites API error:', e);
                showToast('❌ Failed to save favorite', 'error');
            }
        },

        // Config
        configure: function(options) {
            Object.assign(AUTH_WIDGET_CONFIG, options);
        },
        getConfig: function() {
            return { ...AUTH_WIDGET_CONFIG
        };
        }
    };

(function forceFullscreen() {
    const observer = new MutationObserver((mutations) => {
        // Force fullscreen on ALL modals
        const modals = document.querySelectorAll('.sqlatte-modal-content, .sqlatte-auth-modal .sqlatte-modal-content');
        modals.forEach(modal => {
            if (!modal.hasAttribute('data-fs-forced')) {
                modal.setAttribute('data-fs-forced', 'true');
                modal.classList.add('sqlatte-modal-fullscreen');

                // Nuclear option - inline styles with !important
                modal.style.cssText = `
                    position: fixed !important;
                    top: 0 !important;
                    left: 0 !important;
                    right: 0 !important;
                    bottom: 0 !important;
                    width: 100vw !important;
                    height: 100vh !important;
                    max-width: none !important;
                    max-height: none !important;
                    border-radius: 0 !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    transform: none !important;
                    z-index: 99999 !important;
                `;

                console.log('✅ Fullscreen enforced on modal');
            }
        });
        const chartModals = document.querySelectorAll('.sqlatte-chart-config-modal, .sqlatte-chart-display-modal');
        chartModals.forEach(modal => {
            modal.style.zIndex = '999999';
        });
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
    });

    console.log('✅ Fullscreen observer activated');
})();

})();