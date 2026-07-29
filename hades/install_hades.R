# Instala los paquetes de HADES necesarios para run_cohortmethod.R de forma NATIVA
# (sin Docker). En Apple Silicon usa los binarios arm64 de CRAN, asi que baja
# precompilado y casi no compila (la excepcion tipica es rJava, que enlaza con el JDK).
#
# Idempotente: solo instala lo que falta. Descarga el driver JDBC de Postgres en
# la carpeta indicada por DATABASECONNECTOR_JAR_FOLDER (la setea run_hades_native.sh).
#
# Uso: Rscript hades/install_hades.R
repos <- "https://cloud.r-project.org"

pkgs <- c(
  "rJava",            # puente a la JVM (lo usa DatabaseConnector para JDBC)
  "DatabaseConnector",
  "SqlRender",
  "ParallelLogger",
  "Andromeda",
  "Cyclops",          # C++ (regresion regularizada del propensity score)
  "FeatureExtraction",
  "CohortMethod",
  "jsonlite"
)

missing <- pkgs[!pkgs %in% rownames(installed.packages())]
if (length(missing)) {
  message(">> Instalando: ", paste(missing, collapse = ", "))
  install.packages(missing, repos = repos)
} else {
  message(">> Todos los paquetes ya estan instalados.")
}

# Verificacion dura: que carguen (rJava/Cyclops fallan aca si el JDK/toolchain no esta bien)
invisible(lapply(pkgs, function(p) {
  if (!requireNamespace(p, quietly = TRUE)) stop("No se pudo cargar el paquete: ", p)
}))
message(">> Paquetes OK.")

# Driver JDBC de Postgres en la carpeta compartida (setup + run usan la misma)
jarFolder <- Sys.getenv("DATABASECONNECTOR_JAR_FOLDER")
if (nchar(jarFolder) == 0) stop("Falta DATABASECONNECTOR_JAR_FOLDER en el entorno.")
dir.create(jarFolder, recursive = TRUE, showWarnings = FALSE)

hasDriver <- length(list.files(jarFolder, pattern = "postgresql.*\\.jar$")) > 0
if (!hasDriver) {
  message(">> Descargando driver JDBC de Postgres en ", jarFolder)
  DatabaseConnector::downloadJdbcDrivers("postgresql", pathToDriver = jarFolder)
} else {
  message(">> Driver JDBC de Postgres ya presente.")
}
message(">> Setup HADES nativo completo.")
