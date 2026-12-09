# Node 22 slim image (bcrypt aur sharp ke liye safe)
FROM node:22-slim

# Container ke andar working directory
WORKDIR /app

# Pehle package files copy karein (fast build caching ke liye)
COPY package*.json ./

# Sirf production dependencies install karein
RUN npm ci --omit=dev

# Baaki saara project code copy karein
COPY . .

# Default port (apne .env ke PORT ke hisaab se adjust kar sakte hain)
EXPOSE 5000

# Server start command
CMD ["node", "src/server/server.js"]