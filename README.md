# Fatura • WhatsApp

Painel de faturas próprias, em português, para Cloudflare Workers, D1 e WhatsApp Cloud API. O painel usa uma senha administrativa e sessão de 8 horas. A automação começa desligada.

[Publicar na Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/joaooficial/WhatsApp)

## Conector não oficial para Windows

1. Instale [Node.js 24 LTS atualizado](https://nodejs.org/), [baixe o ZIP](https://github.com/joaooficial/WhatsApp/archive/refs/heads/main.zip) e extraia a pasta. Rode `conector/iniciar.cmd`. O primeiro passo instala as dependências fixadas pelo arquivo de bloqueio do npm. Mantenha a janela aberta.
2. Entre no [painel](https://whatsapp.joaobatistabragajunior234.workers.dev/) e abra **Conector**. Cole ali o código privado impresso pelo terminal. Ele dá acesso ao conector. Nunca o envie em mensagens, fotos ou capturas de tela.
3. No WhatsApp do celular, abra Aparelhos conectados → Conectar aparelho. Escaneie o QR mostrado no computador. Confira o número na aba Conector. Use um número comercial dedicado. O vínculo permite acesso à conta do WhatsApp. A integração não é oficial e há risco de desconexão ou bloqueio. Respeite as políticas e os pedidos de saída.
4. A automação começa pausada. Antes de ativar, confira todas as faturas elegíveis, inclusive as de clientes reais. Para testar, deixe apenas uma fatura própria em aberto com vencimento hoje. Ativar libera os envios a todos os destinatários elegíveis.
5. Com o PC ligado e conectado, o programa consulta a fila a cada 30 segundos, até uma fatura por consulta. O horário é das 9h às 17h59 de Brasília, dois dias antes e no vencimento. Cada tentativa reserva a fatura nessa data, inclusive em caso de erro. Verificar envio exige conferência pelo celular. Não há confirmação de leitura. Números divergentes do retornado pelo WhatsApp são ignorados por segurança.
6. O conector reconhece FATURA, JÁ PAGUEI, ATENDENTE e SAIR em conversas individuais com número identificável. Só os comandos reconhecidos são repassados ao painel. Acompanhe conversas no celular. Após quedas ou com identificadores sem número, pedidos podem não ser processados. Confira antes de retomar. Use Parar avisos para bloquear manualmente. Pausar impede novas reservas, mas um envio em curso pode terminar.
7. A sessão fica em %LOCALAPPDATA%\\.fatura-whatsapp no Windows, fora do GitHub. Fechar a janela para o programa. Para remover o vínculo, revogue no painel e desconecte o aparelho no WhatsApp. Rode `node bot.mjs --novo` na pasta conector para gerar outro código. Depois de desconectar no celular e fechar o programa, renomeie a pasta da sessão para iniciar uma sessão limpa. Mantenha os dados privados.

Para testar sem rede após instalar, rode `node test.mjs` e `node conector/check.mjs` na raiz. O segundo usa SQLite em memória. Para outras implantações, ajuste a URL em conector/bot.mjs. O modo PC não utiliza credenciais da Meta nem ativa a API tarifada.

## Modo manual (padrão sem conector)

Só a senha administrativa é necessária. Em Lembretes, abra a conversa, envie no WhatsApp e registre manualmente. A lista usa a data de Brasília. Confira as respostas pelo celular e use Parar avisos na linha do cliente para atender pedidos de saída. Os disparos pela API oficial ficam bloqueados mesmo se houver credenciais. Para optar pela integração tarifada descrita abaixo, defina ALLOW_PAID_API como yes na configuração do Worker. O banco configurado pertence à implantação original. Para outra conta, remova database_id antes de implantar.

## Publicação

1. Na Cloudflare, conecte o repositório ao Workers Builds, branch main, Worker whatsapp. Deixe o build vazio e publique com `npx wrangler@4 deploy`. O Wrangler provisiona o D1 whatsapp-faturas com o binding DB. Se já existir, confira o vínculo com o banco correto antes de usar. As tabelas são criadas no primeiro acesso autenticado.
2. No Worker, em Settings → Variables and Secrets, adicione como Secret `ADMIN_PASSWORD` com pelo menos 16 caracteres aleatórios. Salve e faça deploy. Abra o endereço HTTPS do Worker. Trocar a senha invalida as sessões. Para produção, configure limitação de tentativas em /api/login e considere Cloudflare Access para o painel, mantendo /webhook acessível à Meta.
3. Somente para a opção paga com API oficial, para ativar o bot, adicione os segredos `WA_TOKEN` (token da Meta com whatsapp_business_messaging), `PHONE_ID` (ID do número comercial), `APP_SECRET` (segredo do aplicativo Meta) e `VERIFY_TOKEN` (valor aleatório que você cria para validar o webhook). Nunca grave credenciais, faturas ou contatos no GitHub.
4. Na Meta, configure a URL HTTPS do Worker com /webhook, use o mesmo VERIFY_TOKEN e assine messages na conta WhatsApp Business. Use um número dedicado. Verifique a versão da Graph API em wrangler.jsonc e a aprovação do modelo abaixo.
5. Teste primeiro com seu próprio número autorizado e uma fatura com vencimento hoje. Em Automação, ative o envio. A ativação vale para todas as faturas elegíveis e pode gerar custos da Meta. Confira o status e teste a resposta FATURA. Use SAIR apenas se desejar bloquear o contato de forma persistente.

## Modelo sugerido

Solicite aprovação de um modelo de utilidade chamado `lembrete_fatura`, idioma pt_BR, só corpo, parâmetros posicionais. Substitua o nome da loja antes de cadastrar.

> Olá, {{1}}! Sua fatura da Loja Exemplo de R$ {{2}} vence em {{3}}. Acesse {{4}} para consultar o pagamento. Se já pagou, responda JÁ PAGUEI. Para atendimento, digite ATENDENTE. Para cancelar os avisos, digite SAIR.

Use apenas para compras próprias autorizadas e elegíveis conforme a [política do WhatsApp](https://business.whatsapp.com/policy). Guarde o comprovante de autorização. Não use para recuperação de dívidas. Use links HTTPS individuais de um provedor confiável que valide a identidade do pagador. O sistema não cria Pix, não debita valores e não consulta o banco.

## Operação com API oficial

- Horário de Brasília (UTC−3), todos os dias das 9h às 17h55, lotes de até dez a cada cinco minutos. Lembretes dois dias antes e no vencimento. Não há recuperação de dias perdidos.
- Uma tentativa por fatura e data. Aceita significa que a API aceitou a solicitação. Confira erros, envios em processamento e falhas de entrega na Meta antes de qualquer ação manual.
- FATURA retorna a próxima fatura aberta. JÁ PAGUEI ou ATENDENTE pausa todas as abertas desse número. Verifique o extrato e altere cada situação manualmente. Concluir uma mensagem apenas organiza a caixa de entrada. Atenda pelo canal humano da empresa. O painel exibe até 100 mensagens priorizando pendências.
- SAIR bloqueia o número. O webhook continua registrando mensagens de contatos cadastrados e cancelamentos com a automação desligada. Defina uma rotina de retenção e exclusão de dados no D1.
- Teste local com Node 24 usando `node test.mjs`. SQLite em memória e API simulada. Para desenvolvimento, configure .dev.vars com credenciais de teste e rode `npx wrangler@4 dev`.
