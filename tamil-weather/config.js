/**
 * config.js
 * Central configuration for Tailwind CSS theme extensions,
 * Open-Meteo API parameters, Chennai location metadata,
 * and Supabase database connection.
 */

// 1. Tailwind CSS Theme Configuration
if (typeof tailwind !== 'undefined') {
    tailwind.config = {
        darkMode: 'media',
        theme: {
            extend: {
                fontFamily: {
                    sans: ['Inter', 'sans-serif'],
                },
                colors: {
                    slate: {
                        850: '#151f32',
                        950: '#090d16',
                    }
                }
            }
        }
    };
}

// 2. Application & Open-Meteo API Configuration
const WEATHER_CONFIG = {
    location: {
        city: 'Chennai',
        state: 'Tamil Nadu',
        country: 'India',
        latitude: 13.0827,
        longitude: 80.2707,
        coordsLabel: '13.0827° N, 80.2707° E'
    },
    api: {
        baseUrl: 'https://api.open-meteo.com/v1/forecast',
        hourlyParams: [
            'temperature_2m',
            'wind_speed_70m',
            'rain',
            'wind_direction_140m'
        ],
        timezone: 'auto',
        forecastDays: 7,
        model: 'cma_grapes_global',
        modelDisplayName: 'CMA-GRAPES Global'
    },
    defaults: {
        tempUnit: 'C', // 'C' or 'F'
        resizeDebounceMs: 150
    },
    /**
     * Builds the exact Open-Meteo endpoint URL dynamically from config
     * @returns {string} Complete API URL
     */
    getApiUrl() {
        const params = new URLSearchParams({
            latitude: this.location.latitude,
            longitude: this.location.longitude,
            hourly: this.api.hourlyParams.join(','),
            timezone: this.api.timezone,
            forecast_days: this.api.forecastDays,
            models: this.api.model
        });
        return `${this.api.baseUrl}?${params.toString()}`;
    }
};

// 3. Supabase Client Configuration
// SECURITY NOTE: Only use your PUBLIC (anon / sb_publishable_...) key here!
// NEVER paste a secret (sb_secret_... / service_role) key into frontend JavaScript.
const SUPABASE_CONFIG = {
    url: 'YOUR_SUPABASE_PROJECT_URL', // e.g., https://xyzcompany.supabase.co
    anonKey: 'sb_publishable_L6fXDygGpALopGkuqrgkuQ_NZz5BhyM',
    edgeFunctionName: 'chennai-weather',
    tables: {
        projects: 'projects',
        weatherLogs: 'weather_logs'
    },
    /**
     * Builds the Supabase Edge Function URL if Project URL is configured
     * @returns {string|null}
     */
    getEdgeFunctionUrl() {
        if (!this.url || !this.url.startsWith('http')) return null;
        return `${this.url.replace(/\/$/, '')}/functions/v1/${this.edgeFunctionName}`;
    }
};

const isSecretKey = SUPABASE_CONFIG.anonKey && SUPABASE_CONFIG.anonKey.startsWith('sb_secret_');
if (isSecretKey) {
    console.error('SECURITY BLOCK: Do not use a sb_secret_ key in frontend config.js! Use your public anon/publishable key instead.');
}

const isSupabaseConfigured =
    typeof supabase !== 'undefined' &&
    !isSecretKey &&
    SUPABASE_CONFIG.url &&
    SUPABASE_CONFIG.url.startsWith('http') &&
    SUPABASE_CONFIG.anonKey &&
    SUPABASE_CONFIG.anonKey !== 'YOUR_SUPABASE_PUBLIC_PUBLISHABLE_OR_ANON_KEY';

const supabaseClient = isSupabaseConfigured
    ? supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey)
    : null;