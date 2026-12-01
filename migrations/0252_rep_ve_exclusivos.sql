-- Representante que PODE VER produtos exclusivos / private label / aguardando no portal (ex.: o dono, que também é representante).
-- Só amplia o que ele vê; vender exclusivo continua exigindo cliente autorizado. Marcado na tela Comercial › Representantes.
ALTER TABLE representantes ADD COLUMN ve_exclusivos INTEGER NOT NULL DEFAULT 0;
