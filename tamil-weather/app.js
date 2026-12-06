// ... existing code ...
// Initialize application once DOM is ready
window.addEventListener('DOMContentLoaded', () => {
    initializeHeaderMetadata();
    updateSupabaseBadge();
    fetchWeatherData();
    fetchLoggedSnapshots();

    // Re-render D3 chart smoothly on window resize
// ... existing code ...
function initializeHeaderMetadata() {
    const { location, api } = WEATHER_CONFIG;
    document.getElementById('city-title').textContent = `${location.city}, ${location.state}`;
    document.getElementById('coords-display').textContent = location.coordsLabel;
    document.getElementById('model-display').textContent = `Model: ${api.modelDisplayName}`;
    document.getElementById('footer-coords').textContent = `Coordinates: ${location.city}, ${location.state}, ${location.country} (${location.coordsLabel})`;
}

/**
 * Updates UI status badge for Supabase connectivity
 */
function updateSupabaseBadge() {
    const badge = document.getElementById('supabase-status-badge');
    if (!badge) return;

    if (typeof supabaseClient !== 'undefined' && supabaseClient) {
        badge.textContent = 'Connected';
        badge.className = 'text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold';
    } else {
        badge.textContent = 'URL Missing';
        badge.className = 'text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold';
    }
}

/**
 * Fetches forecast JSON from Open-Meteo API with error handling
 */
// ... existing code ...
    } finally {
        refreshIcon.classList.remove('animate-spin');
    }
}

/**
 * Saves the currently selected hour snapshot to Supabase 'weather_logs' table
 */
async function saveWeatherSnapshot() {
    if (typeof supabaseClient === 'undefined' || !supabaseClient) {
        showBanner('Supabase Project URL is missing in config.js.', 'error');
        return;
    }
    if (!appState.selectedHourObj) {
        showBanner('No weather telemetry selected to log.', 'error');
        return;
    }

    const hourObj = appState.selectedHourObj;
    const btn = document.getElementById('save-snapshot-btn');
    btn.disabled = true;
    btn.classList.add('opacity-60');

    try {
        const recordedForIso = new Date(`${hourObj.iso}:00+05:30`).toISOString();
        const clampedWindDir = Math.min(360, Math.max(0, Math.round(hourObj.windDir ?? 0)));

        const payload = {
            recorded_for: recordedForIso,
            city: WEATHER_CONFIG.location.city,
            latitude: WEATHER_CONFIG.location.latitude,
            longitude: WEATHER_CONFIG.location.longitude,
            model: WEATHER_CONFIG.api.model,
            temperature_2m: Number((hourObj.tempC ?? 0).toFixed(2)),
            rain: Number((hourObj.rain ?? 0).toFixed(2)),
            wind_speed_70m: Number((hourObj.windSpeed ?? 0).toFixed(2)),
            wind_direction_140m: clampedWindDir
        };

        const { error } = await supabaseClient
            .from(SUPABASE_CONFIG.tables.weatherLogs)
            .insert([payload]);

        if (error) throw error;

        showBanner(`Logged snapshot for ${hourObj.dateKey} ${hourObj.hourStr} to Supabase!`, 'success');
        await fetchLoggedSnapshots();
    } catch (err) {
        console.error('Supabase insert failed:', err);
        showBanner(`Could not save snapshot: ${err.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.classList.remove('opacity-60');
    }
}

/**
 * Fetches recent historical logs from Supabase 'weather_logs' table
 */
async function fetchLoggedSnapshots() {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody || typeof supabaseClient === 'undefined' || !supabaseClient) return;

    try {
        const { data, error } = await supabaseClient
            .from(SUPABASE_CONFIG.tables.weatherLogs)
            .select('*')
            .order('recorded_for', { ascending: false })
            .limit(10);

        if (error) throw error;

        if (!data || data.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="py-6 px-4 text-center text-xs text-slate-400">
                        No snapshots logged yet. Click "Log Snapshot" above to save the selected hour.
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = data.map(row => {
            const recDate = new Date(row.recorded_for).toLocaleString([], {
                month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
            });
            const createdDate = new Date(row.created_at).toLocaleTimeString([], {
                hour: '2-digit', minute: '2-digit'
            });
            return `
                <tr class="hover:bg-slate-50 dark:hover:bg-slate-850/60 transition-colors">
                    <td class="py-3 px-4 whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">${recDate}</td>
                    <td class="py-3 px-4 whitespace-nowrap font-semibold text-amber-600 dark:text-amber-400">${formatTemp(Number(row.temperature_2m))}°${appState.tempUnit}</td>
                    <td class="py-3 px-4 whitespace-nowrap text-blue-600 dark:text-blue-400">${Number(row.rain).toFixed(1)} mm</td>
                    <td class="py-3 px-4 whitespace-nowrap text-teal-600 dark:text-teal-400">${Number(row.wind_speed_70m).toFixed(1)} km/h</td>
                    <td class="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">${row.wind_direction_140m}° (${degreesToCardinal(row.wind_direction_140m)})</td>
                    <td class="py-3 px-4 whitespace-nowrap text-xs text-slate-400">${createdDate}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error('Error fetching weather_logs:', err);
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="py-4 px-4 text-center text-xs text-red-500">
                    Error loading logs: ${err.message}
                </td>
            </tr>
        `;
    }
}

/**
 * Groups flat hourly arrays into structured 7-day objects
// ... existing code ...
function renderAll() {
    if (!appState.days.length) return;
    renderHeroCards(appState.selectedHourObj);
    renderDayCards();
    const activeDay = appState.days[appState.selectedDayIdx];
    document.getElementById('chart-title').textContent = `24-Hour Atmospheric Profile • ${activeDay.dayName}, ${activeDay.monthDay}`;
    document.getElementById('table-heading').textContent = `Hourly Telemetry • ${activeDay.dayName}, ${activeDay.monthDay}`;
    renderChart(activeDay.hours);
    renderHourlyTable(activeDay.hours);
    fetchLoggedSnapshots();
}

/**
 * Updates the 4 top KPI cards with data from a specific hour
// ... existing code ...
function showBanner(msg, type = 'error') {
    const banner = document.getElementById('status-banner');
    const messageEl = document.getElementById('status-message');
    const iconEl = document.getElementById('status-icon');

    banner.classList.remove(
        'hidden',
        'bg-red-50', 'text-red-800', 'border-red-200', 'dark:bg-red-950/50', 'dark:text-red-300', 'dark:border-red-800',
        'bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/50', 'dark:text-emerald-300', 'dark:border-emerald-800'
    );
    if (type === 'success') {
        banner.classList.add('bg-emerald-50', 'text-emerald-800', 'border-emerald-200', 'dark:bg-emerald-950/50', 'dark:text-emerald-300', 'dark:border-emerald-800');
        iconEl.textContent = '✅';
    } else if (type === 'error') {
        banner.classList.add('bg-red-50', 'text-red-800', 'border-red-200', 'dark:bg-red-950/50', 'dark:text-red-300', 'dark:border-red-800');
        iconEl.textContent = '⚠️';
    }
    messageEl.textContent = msg;
}
// ... existing code ...