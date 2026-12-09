# Nginx serve la pagina e fa da ponte verso le API dei servizi Docker.
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html styles.css trace.css light-theme.css app.js /usr/share/nginx/html/
EXPOSE 80
