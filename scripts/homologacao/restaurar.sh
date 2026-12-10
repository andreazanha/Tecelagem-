# Volta o banco de TESTE ao ponto-base (mesmos pedidos para medir). Nunca usa o banco real.
W="node node_modules/wrangler/bin/wrangler.js"
timeout 250 $W d1 time-travel restore rolagem-de-fase-homolog -c wrangler.homolog.jsonc --bookmark=$(cat ../bigtricot-teste/bookmark-base.txt) 2>&1 | grep -ci "restored\|success"
