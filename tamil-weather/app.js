/**
 * app.js
 * Complete weather data fetching, state management, D3.js charting,
 * Supabase Edge Function / DB logging, and UI rendering logic.
 */

let appState = {
    rawData: null,
    days: [],
    selectedDayIdx: 0,
    selectedHourObj: null,
    tempUnit: WEATHER_CONFIG.defaults.tempUnit
};

window.addEventListener('DOMContentLoaded', () => {
    initializeHeaderMetadata();
    updateSupabaseBadge();
    fetchWeatherData();
    fetchLoggedSnapshots();

    let resizeTimer;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (appState.days.length > 0) {
                renderChart(appState.days[appState.selectedDayIdx].hours);
            }
        }, WEATHER_CONFIG.defaults.resizeDebounceMs);
    });
});

function initializeHeaderMetadata() {
    const { location, api } = WEATHER_CONFIG;
    document.getElementById('city-title').textContent = `${location.city}, ${location.state}`;
    document.getElementById('coords-display').textContent = location.coordsLabel;
    document.getElementById('model-display').textContent = `Model: ${api.modelDisplayName}`;
    document.getElementById('footer-coords').textContent = `Coordinates: ${location.city}, ${location.state}, ${location.country} (${location.coordsLabel})`;
}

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

async function fetchWeatherData() {
    const refreshIcon = document.getElementById('refresh-icon');
    refreshIcon.classList.add('animate-spin');
    hideBanner();

    try {
        const edgeUrl = SUPABASE_CONFIG.getEdgeFunctionUrl();
        let data = null;

        if (edgeUrl && isSupabaseConfigured) {
            try {
                const edgeRes = await fetch(edgeUrl, {
                    method: 'GET',
                    headers: {
                        'apikey': SUPABASE_CONFIG.anonKey,
                        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
                    }
                });
                if (edgeRes.ok) {
                    const edgePayload = await edgeRes.json();
                    if (edgePayload && edgePayload.forecast) {
                        data = edgePayload.forecast;
                        if (Array.isArray(edgePayload.logs)) {
                            renderLogsTable(edgePayload.logs);
                        }
                    }
                }
            } catch (edgeErr) {
                console.warn('Edge Function unreachable, falling back to direct Open-Meteo fetch:', edgeErr);
            }
        }

        if (!data) {
            const response = await fetch(WEATHER_CONFIG.getApiUrl());
            if (!response.ok) {
                throw new Error(`HTTP Error ${response.status}: Unable to retrieve weather telemetry.`);
            }
            data = await response.json();
        }

        if (!data || !data.hourly || !data.hourly.time) {
            throw new Error("Malformed response received from Open-Meteo API.");
        }

        appState.rawData = data;
        processWeatherData(data);

        document.getElementById('timezone-display').textContent = `${data.timezone || 'Asia/Kolkata'} (${data.timezone_abbreviation || 'IST'})`;
        const now = new Date();
        document.getElementById('last-updated-tag').textContent = `Synced at ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

        document.getElementById('loading-state').classList.add('hidden');
        document.getElementById('dashboard-content').classList.remove('hidden');

        renderAll();
    } catch (error) {
        console.error("Weather fetch error:", error);
        document.getElementById('loading-state').classList.add('hidden');
        showBanner(`Failed to load ${WEATHER_CONFIG.location.city} forecast: ${error.message}`, 'error');
    } finally {
        refreshIcon.classList.remove('animate-spin');
    }
}

async function saveWeatherSnapshot() {
    if (!supabaseClient) {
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

        const edgeUrl = SUPABASE_CONFIG.getEdgeFunctionUrl();
        let savedViaEdge = false;

        if (edgeUrl) {
            try {
                const edgeRes = await fetch(edgeUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'apikey': SUPABASE_CONFIG.anonKey,
                        'Authorization': `Bearer ${SUPABASE_CONFIG.anonKey}`
                    },
                    body: JSON.stringify(payload)
                });
                if (edgeRes.ok) {
                    savedViaEdge = true;
                }
            } catch (edgeErr) {
                console.warn('Edge Function POST failed, falling back to direct table insert:', edgeErr);
            }
        }

        if (!savedViaEdge) {
            const { error } = await supabaseClient
                .from(SUPABASE_CONFIG.tables.weatherLogs)
                .insert([payload]);

            if (error) throw error;
        }

        showBanner(`Logged snapshot for ${hourObj.dateKey} ${hourObj.hourStr}!`, 'success');
        await fetchLoggedSnapshots();
    } catch (err) {
        console.error('Supabase insert failed:', err);
        showBanner(`Could not save snapshot: ${err.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.classList.remove('opacity-60');
    }
}

async function fetchLoggedSnapshots() {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody || !supabaseClient) return;

    try {
        const { data, error } = await supabaseClient
            .from(SUPABASE_CONFIG.tables.weatherLogs)
            .select('*')
            .order('recorded_for', { ascending: false })
            .limit(10);

        if (error) throw error;
        renderLogsTable(data);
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

function renderLogsTable(data) {
    const tbody = document.getElementById('logs-table-body');
    if (!tbody) return;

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
}

function processWeatherData(data) {
    const { time, temperature_2m, wind_speed_70m, rain, wind_direction_140m } = data.hourly;
    const dayMap = new Map();

    for (let i = 0; i < time.length; i++) {
        const isoStr = time[i];
        const [dateKey, hourStr] = isoStr.split('T');

        const entry = {
            index: i,
            iso: isoStr,
            dateKey: dateKey,
            hourStr: hourStr,
            tempC: temperature_2m[i],
            windSpeed: wind_speed_70m[i],
            rain: rain[i] ?? 0,
            windDir: wind_direction_140m[i]
        };

        if (!dayMap.has(dateKey)) {
            dayMap.set(dateKey, []);
        }
        dayMap.get(dateKey).push(entry);
    }

    const daysArray = [];
    dayMap.forEach((hours, dateKey) => {
        const temps = hours.map(h => h.tempC).filter(v => v !== null);
        const rains = hours.map(h => h.rain).filter(v => v !== null);
        const winds = hours.map(h => h.windSpeed).filter(v => v !== null);

        const minTempC = temps.length ? Math.min(...temps) : 0;
        const maxTempC = temps.length ? Math.max(...temps) : 0;
        const totalRain = rains.reduce((acc, val) => acc + val, 0);
        const maxWind = winds.length ? Math.max(...winds) : 0;

        const dateObj = new Date(dateKey + 'T00:00:00');
        const dayName = dateObj.toLocaleDateString('en-US', { weekday: 'short' });
        const monthDay = dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

        daysArray.push({
            dateKey,
            dayName,
            monthDay,
            minTempC,
            maxTempC,
            totalRain,
            maxWind,
            hours
        });
    });

    appState.days = daysArray;

    const currentHourNum = new Date().getHours();
    const todayHours = daysArray[0]?.hours || [];
    const closestHour = todayHours.find(h => parseInt(h.hourStr.split(':')[0], 10) >= currentHourNum) || todayHours[0];
    appState.selectedHourObj = closestHour;
}

function renderAll() {
    if (!appState.days.length) return;
    renderHeroCards(appState.selectedHourObj);
    renderDayCards();
    const activeDay = appState.days[appState.selectedDayIdx];
    document.getElementById('chart-title').textContent = `24-Hour Atmospheric Profile • ${activeDay.dayName}, ${activeDay.monthDay}`;
    document.getElementById('table-heading').textContent = `Hourly Telemetry • ${activeDay.dayName}, ${activeDay.monthDay}`;
    renderChart(activeDay.hours);
    renderHourlyTable(activeDay.hours);
}

function renderHeroCards(hourObj) {
    if (!hourObj) return;

    const tempVal = formatTemp(hourObj.tempC);
    document.getElementById('curr-temp').textContent = `${tempVal}°${appState.tempUnit}`;

    let feelLabel = "Warm";
    if (hourObj.tempC >= 33) feelLabel = "Hot & Humid";
    else if (hourObj.tempC >= 28) feelLabel = "Tropical Warm";
    else if (hourObj.tempC < 24) feelLabel = "Pleasant";
    document.getElementById('curr-temp-feel').textContent = feelLabel;
    document.getElementById('curr-time-label').textContent = `Forecast for ${hourObj.dateKey} at ${hourObj.hourStr}`;

    const rainVal = Number(hourObj.rain || 0).toFixed(1);
    document.getElementById('curr-rain').textContent = rainVal;
    let rainStatus = "Dry conditions expected";
    if (hourObj.rain > 7.5) rainStatus = "Heavy monsoon downpour";
    else if (hourObj.rain > 2.5) rainStatus = "Moderate rainfall";
    else if (hourObj.rain > 0) rainStatus = "Light drizzle / passing shower";
    document.getElementById('curr-rain-status').textContent = rainStatus;

    const windVal = hourObj.windSpeed !== null ? hourObj.windSpeed.toFixed(1) : '--';
    document.getElementById('curr-wind-speed').textContent = windVal;
    let windDesc = "Calm coastal air";
    if (hourObj.windSpeed > 30) windDesc = "Strong coastal gusts";
    else if (hourObj.windSpeed > 18) windDesc = "Fresh Bay of Bengal breeze";
    else if (hourObj.windSpeed > 8) windDesc = "Gentle sea breeze";
    document.getElementById('curr-wind-desc').textContent = windDesc;

    const dirDeg = hourObj.windDir !== null ? Math.round(hourObj.windDir) : 0;
    document.getElementById('curr-wind-dir-deg').textContent = `${dirDeg}°`;
    document.getElementById('curr-wind-dir-cardinal').textContent = degreesToCardinal(dirDeg);
    document.getElementById('compass-arrow').style.transform = `rotate(${dirDeg}deg)`;
}

function renderDayCards() {
    const container = document.getElementById('day-selector-grid');
    container.innerHTML = '';

    appState.days.forEach((day, idx) => {
        const isSelected = idx === appState.selectedDayIdx;
        const card = document.createElement('button');
        card.type = 'button';
        card.onclick = () => selectDay(idx);
        card.className = `text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
            isSelected
                ? 'bg-sky-500/10 border-sky-500 ring-1 ring-sky-500 dark:bg-sky-500/15'
                : 'bg-slate-50/70 dark:bg-slate-850/70 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
        }`;

        const maxT = formatTemp(day.maxTempC);
        const minT = formatTemp(day.minTempC);
        const hasRain = day.totalRain > 0.2;

        card.innerHTML = `
            <div class="flex items-center justify-between w-full">
                <span class="text-xs font-bold ${isSelected ? 'text-sky-600 dark:text-sky-400' : 'text-slate-700 dark:text-slate-200'}">
                    ${idx === 0 ? 'Today' : day.dayName}
                </span>
                <span class="text-[11px] text-slate-400">${day.monthDay}</span>
            </div>
            <div class="my-2 flex items-center justify-between">
                <div class="flex items-baseline gap-1.5">
                    <span class="text-base font-bold text-slate-900 dark:text-white">${maxT}°</span>
                    <span class="text-xs text-slate-400">${minT}°</span>
                </div>
                ${hasRain ? `
                    <span class="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded-md">
                        💧 ${day.totalRain.toFixed(1)}mm
                    </span>
                ` : `
                    <span class="text-[11px] text-amber-500">☀️ Dry</span>
                `}
            </div>
            <div class="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                Peak wind: ${day.maxWind.toFixed(0)} km/h
            </div>
        `;
        container.appendChild(card);
    });
}

function renderChart(hoursData) {
    const svg = d3.select('#weather-chart');
    svg.selectAll('*').remove();

    const wrapper = document.getElementById('chart-wrapper');
    const fullWidth = wrapper.clientWidth;
    const fullHeight = wrapper.clientHeight;
    if (fullWidth <= 0 || fullHeight <= 0) return;

    const margin = { top: 20, right: 42, bottom: 30, left: 40 };
    const width = fullWidth - margin.left - margin.right;
    const height = fullHeight - margin.top - margin.bottom;

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3.scaleBand()
        .domain(hoursData.map(d => d.hourStr))
        .range([0, width])
        .padding(0.25);

    const tempValues = hoursData.map(d => convertTemp(d.tempC));
    const minT = Math.floor(d3.min(tempValues) - 2);
    const maxT = Math.ceil(d3.max(tempValues) + 2);
    const yTemp = d3.scaleLinear().domain([minT, maxT]).range([height, 0]);

    const maxWind = Math.max(35, Math.ceil(d3.max(hoursData, d => d.windSpeed) + 5));
    const yWind = d3.scaleLinear().domain([0, maxWind]).range([height, 0]);

    const maxRain = Math.max(5, d3.max(hoursData, d => d.rain) * 1.2);
    const yRain = d3.scaleLinear().domain([0, maxRain]).range([height, 0]);

    g.append('g')
        .attr('class', 'grid opacity-15')
        .call(d3.axisLeft(yTemp).ticks(5).tickSize(-width).tickFormat(''));

    const tickStep = width < 500 ? 4 : 2;
    const xAxis = d3.axisBottom(x)
        .tickValues(hoursData.filter((_, i) => i % tickStep === 0).map(d => d.hourStr));

    g.append('g')
        .attr('transform', `translate(0,${height})`)
        .call(xAxis)
        .selectAll('text')
        .attr('class', 'text-[11px] fill-slate-500 dark:fill-slate-400');

    g.append('g')
        .call(d3.axisLeft(yTemp).ticks(5).tickFormat(d => `${d}°`))
        .selectAll('text')
        .attr('class', 'text-[11px] fill-amber-600 dark:fill-amber-400 font-medium');

    g.append('g')
        .attr('transform', `translate(${width},0)`)
        .call(d3.axisRight(yWind).ticks(5).tickFormat(d => `${d}`))
        .selectAll('text')
        .attr('class', 'text-[11px] fill-teal-600 dark:fill-teal-400 font-medium');

    g.selectAll('.rain-bar')
        .data(hoursData)
        .enter()
        .append('rect')
        .attr('class', 'rain-bar fill-blue-500/60 dark:fill-blue-400/50')
        .attr('x', d => x(d.hourStr))
        .attr('y', d => yRain(d.rain))
        .attr('width', x.bandwidth())
        .attr('height', d => Math.max(0, height - yRain(d.rain)))
        .attr('rx', 3);

    const windLine = d3.line()
        .x(d => x(d.hourStr) + x.bandwidth() / 2)
        .y(d => yWind(d.windSpeed))
        .curve(d3.curveMonotoneX);

    g.append('path')
        .datum(hoursData)
        .attr('fill', 'none')
        .attr('stroke', '#14b8a6')
        .attr('stroke-width', 2)
        .attr('stroke-dasharray', '4,3')
        .attr('d', windLine);

    const tempLine = d3.line()
        .x(d => x(d.hourStr) + x.bandwidth() / 2)
        .y(d => yTemp(convertTemp(d.tempC)))
        .curve(d3.curveMonotoneX);

    g.append('path')
        .datum(hoursData)
        .attr('fill', 'none')
        .attr('stroke', '#f59e0b')
        .attr('stroke-width', 3)
        .attr('d', tempLine);

    g.selectAll('.temp-dot')
        .data(hoursData)
        .enter()
        .append('circle')
        .attr('cx', d => x(d.hourStr) + x.bandwidth() / 2)
        .attr('cy', d => yTemp(convertTemp(d.tempC)))
        .attr('r', 3.5)
        .attr('class', 'fill-amber-500 stroke-white dark:stroke-slate-900')
        .attr('stroke-width', 1.5);

    const hoverLine = g.append('line')
        .attr('stroke', '#38bdf8')
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '3,3')
        .attr('y1', 0)
        .attr('y2', height)
        .style('opacity', 0);

    const tooltip = document.getElementById('chart-tooltip');

    function handlePointerMove(event) {
        const [mx] = d3.pointer(event);
        const step = x.step();
        const idx = Math.max(0, Math.min(hoursData.length - 1, Math.floor(mx / step)));
        const d = hoursData[idx];
        if (!d) return;

        const cx = x(d.hourStr) + x.bandwidth() / 2;
        hoverLine.attr('x1', cx).attr('x2', cx).style('opacity', 1);

        document.getElementById('tt-time').textContent = `${d.dateKey} • ${d.hourStr}`;
        document.getElementById('tt-temp').textContent = `${formatTemp(d.tempC)}°${appState.tempUnit}`;
        document.getElementById('tt-rain').textContent = `${d.rain.toFixed(1)} mm`;
        document.getElementById('tt-wind').textContent = `${d.windSpeed.toFixed(1)} km/h`;
        document.getElementById('tt-dir').textContent = `${Math.round(d.windDir)}° (${degreesToCardinal(d.windDir)})`;

        tooltip.classList.remove('hidden');

        const ttWidth = tooltip.offsetWidth || 170;
        let leftPos = cx + margin.left + 12;
        if (leftPos + ttWidth > fullWidth) {
            leftPos = cx + margin.left - ttWidth - 12;
        }
        tooltip.style.left = `${Math.max(8, leftPos)}px`;
        tooltip.style.top = `16px`;
    }

    g.append('rect')
        .attr('width', width)
        .attr('height', height)
        .attr('fill', 'transparent')
        .style('cursor', 'crosshair')
        .on('mousemove', handlePointerMove)
        .on('touchmove', (e) => {
            e.preventDefault();
            handlePointerMove(e.touches[0]);
        })
        .on('mouseleave', () => {
            hoverLine.style('opacity', 0);
            tooltip.classList.add('hidden');
        })
        .on('click', (event) => {
            const [mx] = d3.pointer(event);
            const idx = Math.max(0, Math.min(hoursData.length - 1, Math.floor(mx / x.step())));
            if (hoursData[idx]) {
                appState.selectedHourObj = hoursData[idx];
                renderHeroCards(appState.selectedHourObj);
                renderHourlyTable(hoursData);
            }
        });
}

function renderHourlyTable(hoursData) {
    const tbody = document.getElementById('hourly-table-body');
    tbody.innerHTML = '';

    hoursData.forEach(hour => {
        const isSelected = appState.selectedHourObj && appState.selectedHourObj.iso === hour.iso;
        const tr = document.createElement('tr');
        tr.onclick = () => {
            appState.selectedHourObj = hour;
            renderHeroCards(hour);
            renderHourlyTable(hoursData);
        };
        tr.className = `cursor-pointer transition-colors ${
            isSelected
                ? 'bg-sky-500/10 dark:bg-sky-500/15 font-medium'
                : 'hover:bg-slate-50 dark:hover:bg-slate-850/60'
        }`;

        const rainBadge = hour.rain > 0
            ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-500/15 text-blue-600 dark:text-blue-400">${hour.rain.toFixed(1)} mm</span>`
            : `<span class="text-slate-400 text-xs">0.0 mm</span>`;

        tr.innerHTML = `
            <td class="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-200">
                ${hour.hourStr}
                ${isSelected ? '<span class="ml-2 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-sky-500 text-white">Active</span>' : ''}
            </td>
            <td class="py-3 px-4 whitespace-nowrap font-semibold text-amber-600 dark:text-amber-400">
                ${formatTemp(hour.tempC)}°${appState.tempUnit}
            </td>
            <td class="py-3 px-4 whitespace-nowrap">
                ${rainBadge}
            </td>
            <td class="py-3 px-4 whitespace-nowrap text-teal-600 dark:text-teal-400 font-medium">
                ${hour.windSpeed.toFixed(1)} km/h
            </td>
            <td class="py-3 px-4 whitespace-nowrap">
                <div class="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <svg class="w-3.5 h-3.5 text-indigo-500" style="transform: rotate(${hour.windDir}deg)" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M10 2l4.5 14-4.5-3.5L5.5 16 10 2z"/>
                    </svg>
                    <span>${Math.round(hour.windDir)}° (${degreesToCardinal(hour.windDir)})</span>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function selectDay(dayIndex) {
    appState.selectedDayIdx = dayIndex;
    const dayHours = appState.days[dayIndex].hours;
    if (dayIndex === 0) {
        const currentHourNum = new Date().getHours();
        appState.selectedHourObj = dayHours.find(h => parseInt(h.hourStr.split(':')[0], 10) >= currentHourNum) || dayHours[0];
    } else {
        appState.selectedHourObj = dayHours[12] || dayHours[0];
    }
    renderAll();
}

function setTempUnit(unit) {
    appState.tempUnit = unit;
    const btnC = document.getElementById('btn-unit-c');
    const btnF = document.getElementById('btn-unit-f');

    if (unit === 'C') {
        btnC.className = "px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm transition-all";
        btnF.className = "px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all";
    } else {
        btnF.className = "px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm transition-all";
        btnC.className = "px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-all";
    }
    renderAll();
}

function convertTemp(tempC) {
    if (tempC === null || tempC === undefined) return 0;
    return appState.tempUnit === 'F' ? (tempC * 9 / 5) + 32 : tempC;
}

function formatTemp(tempC) {
    return convertTemp(tempC).toFixed(1);
}

function degreesToCardinal(deg) {
    if (deg === null || deg === undefined) return '--';
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const idx = Math.round(((deg %= 360) < 0 ? deg + 360 : deg) / 22.5) % 16;
    return directions[idx];
}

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
    } else {
        banner.classList.add('bg-red-50', 'text-red-800', 'border-red-200', 'dark:bg-red-950/50', 'dark:text-red-300', 'dark:border-red-800');
        iconEl.textContent = '⚠️';
    }
    messageEl.textContent = msg;
}

function hideBanner() {
    document.getElementById('status-banner').classList.add('hidden');
}