import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../../.env') });

// Dynamic import to ensure env vars are loaded before the module is evaluated
const { default: seedPlans } = await import('./plan.seeder.js');

// You can put any db URL here
const PROD_DB_URL = process.env.DB_URL || 'mongodb://localhost:27017/instantx?retryWrites=true&w=majority';

async function main() {
    try {
        console.log('Connecting to database...');
        await mongoose.connect(PROD_DB_URL, { maxPoolSize: 10 });
        console.log('Connected successfully!');

        // Pass `true` to reinsert (delete existing plans first) 
        // or `false` to only insert if no plans exist
        await seedPlans(true);

        console.log('Plans seeded successfully!');
    } catch (error) {
        console.error('Error seeding plans:', error);
    } finally {
        await mongoose.connection.close();
        console.log('Connection closed.');
        process.exit(0);
    }
}

main();