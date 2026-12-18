import * as rawConfig from "./config.json";

export type SemesterDefinition = {
    id: string;
    name: string;
    suffix: string;
    dates: {
        priority_registration: string | null;
        first_day_of_classes: string | null;
        add_drop_deadline: string | null;
        source: string | null;
    };
    prefixes?: string[];
};

type SemestersConfig = {
    current: string;
    fallback: string;
    semesters: SemesterDefinition[];
};

type ScraperConfig = {
    batch_size: number;
    prefixes: string[];
    prefix_weights: Record<string, number>;
};

type AppConfig = {
    semesters: SemestersConfig;
    scraper: ScraperConfig;
};

const config = rawConfig as AppConfig;

export const APP_CONFIG = config;
export const SCRAPER_CONFIG = config.scraper;
export const SEMESTER_DEFINITIONS: SemesterDefinition[] = config.semesters.semesters;
export const CURRENT_SEMESTER_ID = config.semesters.current;
export const FALLBACK_SEMESTER_ID = config.semesters.fallback;
export const SEMESTER_NAME_BY_ID: Record<string, string> = Object.fromEntries(
    SEMESTER_DEFINITIONS.map((semester) => [semester.id, semester.name]),
);

export const SEMESTER_DATES_BY_ID: Record<string, SemesterDefinition["dates"]> = Object.fromEntries(
    SEMESTER_DEFINITIONS.map(({id, dates}) => [id, dates]),
);
