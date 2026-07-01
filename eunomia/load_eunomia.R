library(DatabaseConnector)
library(Eunomia)

cd <- createConnectionDetails(
  dbms     = "postgresql",
  server   = paste0(Sys.getenv("DB_HOST"), "/", Sys.getenv("DB_NAME")),
  port     = as.integer(Sys.getenv("DB_PORT")),
  user     = Sys.getenv("DB_USER"),
  password = Sys.getenv("DB_PASS")
)

message("Conectando a PostgreSQL...")
insertEunomiaData(cd, cdmDatabaseSchema = "cdm", vocabDatabaseSchema = "vocab")
message("Eunomia cargado exitosamente.")
