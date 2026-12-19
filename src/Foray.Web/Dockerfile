# Build from the repository root: docker build -f src/Foray.Web/Dockerfile .
FROM node:24-slim AS client
WORKDIR /src/Foray.Web/client
COPY src/Foray.Web/client/package.json src/Foray.Web/client/package-lock.json ./
RUN npm ci
COPY src/Foray.Web/client/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS server
WORKDIR /src
COPY src/Foray.Core/Foray.Core.csproj Foray.Core/
COPY src/Foray.Web/Foray.Web.csproj Foray.Web/
RUN dotnet restore Foray.Web/Foray.Web.csproj
COPY src/Foray.Core/ Foray.Core/
COPY src/Foray.Web/ Foray.Web/
COPY --from=client /src/Foray.Web/wwwroot Foray.Web/wwwroot
RUN dotnet publish Foray.Web/Foray.Web.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=server /app ./
COPY data/ data/
# Foray writes to two folders. /state holds accounts, pins and sign-in keys: mount a volume here to keep them.
# /cache holds tiles downloaded from Overture, kept so they needn't be fetched again; losing it costs nothing.
RUN mkdir /state /cache && chown $APP_UID /state /cache
ENV DataPath=/app/data StatePath=/state TileCachePath=/cache ASPNETCORE_HTTP_PORTS=8080
# One garbage collector that gives memory back, instead of one per core: Foray is meant to fit in a small container.
ENV DOTNET_gcServer=0 DOTNET_GCConserveMemory=5
EXPOSE 8080
VOLUME /state /cache
USER $APP_UID
ENTRYPOINT ["dotnet", "Foray.Web.dll"]
