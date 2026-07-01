# Con Rosetta habilitada en Docker Desktop, esta imagen amd64 corre en Mac M-chip
FROM --platform=linux/amd64 ohdsi/broadsea-hades:latest

# Achilles no está en broadsea-hades, lo agregamos encima
RUN Rscript -e "remotes::install_github('OHDSI/Achilles'); stopifnot(requireNamespace('Achilles'))"

COPY run_achilles.R /run_achilles.R
CMD ["Rscript", "/run_achilles.R"]
