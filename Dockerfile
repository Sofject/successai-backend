# Use a smaller Node.js base image
FROM node:18.20.5-slim as base

# Set the working directory
WORKDIR /app

# Install pnpm globally using --no-cache to prevent unnecessary layers
RUN npm install -g --no-cache pnpm

# Install build dependencies only in a build stage
FROM base as build

# Install Python and build tools (only for the build stage)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pip build-essential && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Copy package files and install dependencies in a single layer
COPY package.json pnpm-lock.yaml ./
RUN pnpm install

# Copy the application code
COPY . .

# Use a final stage to reduce the image size
FROM base as final

# Copy only the necessary files from the build stage
COPY --from=build /app /app

# Ensure entrypoint script is executable
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

# Expose the application port
EXPOSE 3300

# Use entrypoint script
ENTRYPOINT ["/bin/sh", "/app/entrypoint.sh"]

# Default command
CMD ["pnpm", "dev"]
