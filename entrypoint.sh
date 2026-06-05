#!/bin/sh

# Check if node_modules exists or package.json has changed
if [ ! -d "node_modules" ] || [ package.json -nt node_modules ]; then
  echo "Installing dependencies..."
  pnpm install
else
  echo "Dependencies are up-to-date."
fi

# Run the main process
exec "$@"
