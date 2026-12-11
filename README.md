# Explorador de Músicas

Página única para montar uma biblioteca de músicas e explorar como artistas, álbuns e palavras das letras se conectam. Roda inteiramente no navegador, sem backend, e os dados ficam salvos no próprio computador do usuário.

## Funcionalidades

- **Adicionar música:** a partir de artista e título, busca a letra no [lyrics.ovh](https://lyrics.ovh) e o álbum, o ano e a capa no iTunes, com MusicBrainz como reserva. Se algo não for encontrado, a música é salva mesmo assim, e a letra, o álbum e o ano podem ser informados manualmente.
- **Adicionar várias de uma vez:** cole uma lista no formato `Artista - Título`, uma por linha, e as músicas são buscadas em paralelo.
- **Grafo de conexões:** músicas, álbuns e artistas ligados entre si, com zoom, nós arrastáveis e destaque dos vizinhos ao passar o mouse. Clicar em um nó abre os detalhes.
- **Letra e palavras:** exibe a letra completa e as palavras mais frequentes, ignorando stopwords em português e inglês.
- **Relações entre palavras:** um segundo grafo mostra as palavras que aparecem juntas na mesma linha e as outras músicas da biblioteca que usam as mesmas palavras.
- **Anotações:** campo de notas por música, salvo automaticamente. Também é possível selecionar um trecho da letra e anotar sobre ele, com o trecho destacado no texto.
- **Busca:** filtra a lista e o grafo por título, artista, álbum, letra e notas.
- **Bibliotecas grandes:** a busca usa um índice em cache, a lista é paginada ("Mostrar mais") e, em grafos com muitos nós, os títulos das músicas só aparecem ao aproximar o zoom. Acima de 400 músicas visíveis, o grafo mostra só artistas e álbuns (a busca reduz a lista e traz as músicas de volta). Os dados ficam no IndexedDB, que não tem o limite de ~5 MB do `localStorage`, e cada alteração grava apenas a música afetada.
- **Exportar e importar:** salva a biblioteca em um arquivo JSON e a restaura depois, útil para backup ou para trocar de computador.
- **Tema escuro e layout responsivo:** o tema acompanha o sistema e pode ser alternado no topo da página. O layout se adapta a telas pequenas.

## Como executar

1. Manter `index.html`, `style.css` e `app.js` na mesma pasta.
2. Abrir o `index.html` em um navegador moderno (Chrome, Firefox, Safari ou Edge).

Não há instalação nem etapa de build. A página também pode ser publicada em qualquer hospedagem de arquivos estáticos, como o GitHub Pages.

É necessária conexão com a internet para buscar letras e álbuns e para carregar o D3 e as fontes. Sem conexão, a lista, as letras e as anotações continuam disponíveis, mas o grafo não é exibido.

## Possibilidades de uso

- **Estudo de letras:** identificar temas e palavras recorrentes em uma música ou em um artista.
- **Comparação entre músicas:** descobrir quais músicas compartilham vocabulário, inclusive de artistas diferentes.
- **Aprendizado de idiomas:** acompanhar a letra e o vocabulário de músicas em outra língua.
- **Análise literária e musical:** registrar interpretações e referências sobre trechos específicos.
- **Diário musical:** guardar impressões e memórias associadas a cada música.
- **Mapa de uma coleção:** visualizar como álbuns e artistas de uma biblioteca se agrupam.

## Dados e privacidade

Os dados ficam no IndexedDB do navegador (com o `localStorage` como alternativa quando ele não está disponível), na máquina e no navegador em que a página foi usada. Bibliotecas criadas em versões anteriores, que usavam `localStorage`, são migradas automaticamente na primeira abertura. Nada é enviado a um servidor próprio. Somente as buscas de letra e de álbum consultam serviços externos. Limpar os dados do site apaga a biblioteca, por isso é recomendável exportar uma cópia de vez em quando.

## Limitações

- O lyrics.ovh nem sempre encontra a letra, principalmente com grafias não oficiais do artista ou da música. Nesses casos, a letra pode ser colada manualmente.
- Letras são conteúdo protegido por direitos autorais e devem ser usadas apenas para estudo pessoal.
- Abrir a página em uma pré-visualização restrita (de editores ou chats) pode bloquear o carregamento do CSS e do JS. O ideal é abrir o `index.html` diretamente no navegador.

## Estrutura

```
index.html   estrutura da página
style.css    visual, temas claro e escuro e layout responsivo
app.js       dados, buscas nas APIs, análise de palavras, grafos e interface
```

## Tecnologias

HTML, CSS e JavaScript puros, com [D3.js](https://d3js.org) 7 carregado por CDN para os grafos. Letras via lyrics.ovh e metadados via iTunes Search e MusicBrainz.
