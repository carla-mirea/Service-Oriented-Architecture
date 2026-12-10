# 1. Start from an image that already has Node.js 22 installed
FROM node:22-alpine

# 2. All following commands run inside /app in the container
WORKDIR /app

# 3. Copy only package.json first and install dependencies
#    (Docker caches this layer, so it reinstalls only when dependencies change)
COPY package*.json ./
RUN npm install --omit=dev

# 4. Copy the rest of the code
COPY . .

# 5. The app listens on port 3000 inside the container
EXPOSE 3000

# 6. Command that runs when the container starts
CMD ["node", "index.js"]
