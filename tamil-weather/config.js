/**
 * config.js
 * Central configuration for Tailwind CSS theme extensions,
 * Open-Meteo API parameters, and Chennai location metadata.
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

// 2. Application & API Configuration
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