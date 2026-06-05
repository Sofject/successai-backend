import axios from "axios";
import Constants from "./constants.js";
import { development, production } from "./urlsToBePingSite24x7.js";
import rollbar from "./rollbar.js";

export async function pingSite24x7(cronjob, trigger) {
    if (!(process.env.NODE_ENV === 'local')) {
        const environment = process.env.NODE_ENV;
        const { start, end } = (environment == 'development' ? development[cronjob] : production[cronjob]);
        try {
            if (trigger == Constants.CRON_START) {
                await axios.get(start, { timeout: 10000 });
            } else if (trigger == Constants.CRON_END) {
                await axios.get(end, { timeout: 10000 });
            }
        } catch (error) {
            console.error('Error during the warm-up process:', error);
            rollbar.error('Error during the warm-up process:', error);
        }
    }
};