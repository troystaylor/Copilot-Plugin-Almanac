FROM mcr.microsoft.com/azurelinux/base/nodejs:24.22.3-2-azl3.0.20261128

WORKDIR /app

# The sync only needs its own scripts; the site is built by GitHub Actions in the repo.
COPY scripts scripts
COPY package.json ./

CMD ["node", "scripts/refresh.mjs"]
