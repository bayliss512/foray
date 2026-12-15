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
# The only folder Foray writes to: accounts, pins and sign-in keys. Mount a volume here to keep them.
RUN mkdir /state && chown $APP_UID /state
ENV DataPath=/app/data StatePath=/state ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
VOLUME /state
USER $APP_UID
ENTRYPOINT ["dotnet", "Foray.Web.dll"]
