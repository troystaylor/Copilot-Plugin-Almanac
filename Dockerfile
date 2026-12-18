FROM mcr.microsoft.com/azurelinux/base/nodejs:24.22.3-2-azl3.0.20261128

WORKDIR /app

# Dependencies first so they cache between builds.
COPY package.json package-lock.json ./
RUN npm ci

COPY api/package.json api/package-lock.json api/
RUN cd api && npm ci --omit=dev

RUN npm install -g @azure/static-web-apps-cli

# The Static Web Apps deploy tool is a .NET program. This minimal image has no ICU libraries, so run it without them.
ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1

COPY . .

CMD ["node", "scripts/refresh.mjs"]
