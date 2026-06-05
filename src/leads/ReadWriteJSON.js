import fs from 'fs';
import path from 'path';

// Function to read a text file containing comma-separated values
export const readKeysFromFile = (filePath) => {
  try {
    const absolutePath = path.resolve(filePath);
    const fileContents = fs.readFileSync(absolutePath, 'utf-8');
    return fileContents;
  } catch (error) {
    console.error(`Error reading file ${filePath}:`, error);
    throw error;
  }
};

// Function to write an array of keys to a file
export const writeKeysToFile = (keys, filePath) => {
  try {
    const absolutePath = path.resolve(filePath);
    const dataString = keys.join(',');
    fs.writeFileSync(absolutePath, dataString, 'utf-8');
  } catch (error) {
    console.error(`Error writing to file ${filePath}:`, error);
    throw error;
  }
};
