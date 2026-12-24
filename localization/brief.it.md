# Brief di gioco: RTS in stile Warcraft con agenti IA al comando di robot da combattimento e controllo vocale

*Concept per un gioco di strategia in tempo reale · versione 0.1 · titolo provvisorio da definire*

## 1. Concept

Un gioco di strategia in tempo reale in stile isometrico e cartoonesco. Il giocatore raccoglie risorse, sviluppa la base e impartisce istruzioni vocali agli agenti di IA generativa che progettano e producono robot da combattimento. I robot si affrontano automaticamente in grandi scontri frontali. L'obiettivo è sfondare le difese e conquistare la base avversaria.

L'esperienza centrale consiste nell'ideare una soluzione ingegneristica, vederla realizzata in un nuovo lotto di robot e verificarla in battaglia. La vittoria dipende dall'economia, dalla rapidità nell'adattare i progetti e dalla comprensione dei compromessi.

[Mockup del gioco](#mockup)

Gli agenti di IA generativa sono modelli linguistici di grandi dimensioni. Il gioco invia loro via rete le informazioni tattiche correnti e riceve istruzioni per modificare lo stato di gioco in funzione della vittoria.

Il giocatore impartisce istruzioni a voce o per iscritto. Il modello le converte in comandi per il mondo di gioco.

Il documento descrive il concept. Le risorse, i componenti e l'ambito del prodotto minimo presentati di seguito sono proposte da verificare.

## 2. Ruolo del giocatore e ciclo di gioco

Il giocatore stabilisce obiettivi produttivi, ingegneristici e di combattimento, assegna risorse e adatta le istruzioni agli agenti IA durante gli scontri in tempo reale. Il controllo manuale delle singole unità è estraneo al ciclo di gioco principale.

Ciclo della partita: organizzare l'estrazione → produrre un primo lotto → osservare lo scontro → individuare un punto debole → far definire al giocatore o all'LLM una modifica al progetto o al comportamento → produrre un nuovo lotto → far avanzare il fronte → conquistare la base nemica.

Le modifiche valgono per i lotti successivi. Le macchine già prodotte mantengono il proprio equipaggiamento. Ogni decisione ha quindi un costo e produce effetti con un certo ritardo.

## 3. Economia delle risorse

La raccolta avviene sulla mappa. I robot operai raccolgono le materie prime e le trasportano alla base. Per espandere l'economia occorre guadagnare territorio e proteggere gli operai. Le risorse minime proposte sono le seguenti.

Il metallo proviene da giacimenti e rottami. Serve per scafi, corazze ed edifici.

I componenti si ricavano dal metallo. Servono per motori, armi, sensori e moduli specializzati.

L'energia elettrica dipende dalla capacità dei generatori. Limita la quantità di attività di estrazione, produzione e riparazione che si possono svolgere contemporaneamente. L'energia della base va distinta dall'alimentazione del singolo robot.

Tra le scelte principali ci sono produrre più operai o potenziare l'esercito, costruire una fabbrica o migliorare il modello attuale, estrarre al sicuro vicino alla base o contendersi le risorse centrali. Recuperare metallo dai rottami rende più prezioso il controllo del campo di battaglia.

## 4. Vincoli di progettazione dei robot

Le risorse coprono la produzione. I vincoli fisici restano in vigore. Portare al massimo corazza, gittata, potenza di fuoco e velocità insieme deve avere conseguenze significative.

Massa. Corazza, armi e moduli aumentano il peso. Con la stessa propulsione, una macchina più pesante si muove e accelera più lentamente.

Potenza. Motore, armi ed equipaggiamento devono rientrare nella capacità dell'alimentazione.

Volume. Lo scafo ha spazio limitato per motore, munizioni, batteria e raffreddamento.

Calore. Il fuoco intenso e l'uso prolungato dell'equipaggiamento possono causare surriscaldamento. Il raffreddamento occupa spazio e aggiunge peso.

Stabilità. Le armi pesanti richiedono un telaio adatto. Alcuni sistemi possono sparare solo da fermi o dopo il dispiegamento.

Produzione. Una macchina complessa costa di più e richiede più tempo. Una singola unità pesante va confrontata con varie unità semplici che possono entrare in campo prima.

Per esempio, una corazza rinforzata e un cannone pesante a lunga gittata migliorano resistenza e potenza di fuoco, ma riducono la velocità. Un motore più potente richiede risorse, spazio ed energia.

## 5. Agenti di IA generativa e istruzioni vocali

L'agente di produzione svolge anche il ruolo di progettista. Traduce le richieste del giocatore in una configurazione valida, verifica i vincoli, spiega le conseguenze e gestisce i lotti.

L'agente che dirige i robot in battaglia gestisce tattiche, formazione, distanza di ingaggio, scelta dei bersagli e condizioni di ritirata.

Il motore di gioco esegue questi piani in un ciclo deterministico.

Esempio di comando: «Rinforza la corazza frontale e monta un cannone a lunga gittata. Puoi sacrificare la velocità, ma non aumentare il costo di più di un quarto».

Esempio di risposta: «Rinforzerò la corazza frontale e sostituirò l'arma. La macchina sarà più lenta e l'aumento di costo resterà entro il limite. La nuova configurazione sarà usata nel prossimo lotto». L'esempio illustra l'interazione. I valori di bilanciamento vanno ancora verificati.

Prima dell'avvio della produzione, il giocatore vede una breve conferma, il cambiamento delle statistiche, il costo e il tempo di produzione. Se i requisiti entrano in conflitto, l'agente propone un compromesso concreto. È possibile annullare o chiarire un comando, oppure scriverlo anziché pronunciarlo.

L'LLM sceglie tra componenti e azioni consentiti. Il gioco calcola le statistiche, convalida il progetto ed esegue il combattimento. Il modello non può assegnare bonus arbitrari né controllare i robot fotogramma per fotogramma.

Il giocatore può anche dare ordini come «avanza» o «attacca da lontano». L'LLM li converte in una configurazione deterministica per i robot sul campo, che il motore esegue.

## 6. Combattimento, territorio e vittoria

Gli eserciti avanzano automaticamente e si scontrano al fronte. I progetti devono avere punti di forza e debolezze riconoscibili. Le macchine pesanti tengono la linea, quelle veloci aggirano il nemico e minacciano gli operai e quelle a lunga gittata hanno bisogno di copertura.

I giacimenti tra le basi legano il combattimento all'economia. Un'avanzata apre nuove fonti di materie prime, ma occorre difendere il territorio conquistato.

L'obiettivo è conquistare la base nemica. Per il prototipo si propone una condizione verificabile: distruggere il centro di comando principale. La possibilità di catturarlo resta aperta.

## 7. Direzione visiva e interfaccia

Prospettiva isometrica cartoonesca con la leggibilità dei classici RTS come Warcraft: silhouette grandi, proporzioni accentuate, robot espressivi ed edifici riconoscibili. Il concept mostra un'arena pianeggiante senza montagne, rocce, dislivelli o elementi decorativi del paesaggio.

Le fazioni si distinguono per colore. Corazza, tipo di telaio e armi sono visibili sul modello, quindi i potenziamenti cambiano l'aspetto. Disegni e battute degli agenti possono essere umoristici, mantenendo chiari i comandi.

L'interfaccia mostra le risorse, la potenza della base, la minimappa, l'estrazione e le code delle fabbriche. Il pannello di progettazione contiene il ritratto dell'agente, il microfono, il comando riconosciuto, l'anteprima del modello e il confronto delle statistiche.

## 8. Primo prototipo proposto

Una mappa pianeggiante, due basi, un giocatore contro un avversario IA semplice. Includere operai, metallo ed energia. I componenti possono arrivare dopo la verifica del ciclo di base. Includere una fabbrica e un agente progettista controllato a voce.

Usare un insieme ridotto di parti: telai leggeri e pesanti, diversi tipi di corazza, armi a corta e lunga gittata e due sistemi di propulsione. Le unità avanzano automaticamente, vengono prodotte a lotti e cambiano aspetto in base alla configurazione.

Il prototipo deve mostrare che il giocatore sa raccogliere e spendere risorse, un ordine vocale porta a un nuovo progetto comprensibile e la modifica ha un effetto visibile sullo scontro che aiuta ad avvicinarsi alla vittoria.

Generazione libera della geometria, codice di comportamento arbitrario prodotto dal modello, alberi di ricerca complessi, campagne e PvP online sono fuori dall'ambito di questa fase.

## 9. Criteri di verifica e decisioni aperte

Osservare se il giocatore capisce perché ha perso e riesce a descrivere un cambiamento utile con parole comuni. Verificare che il risultato rispetti l'istruzione, che il compromesso ingegneristico sia evidente senza un lungo resoconto e che l'attesa dell'agente non interrompa il ritmo.

Controllare se emerge un progetto dominante, se troppi robot a bassissimo costo danno un vantaggio eccessivo e se la perdita dell'estrazione rende impossibile il recupero.

Restano aperti la distruzione o la cattura della base, il grado di controllo tattico, la dimensione dei lotti, i test prima della produzione, i limiti di spesa degli agenti, la durata della partita, la scelta del motore e il collegamento al modello vocale.

## 10. Monetizzazione e costo del calcolo IA

Il giocatore ricarica un saldo di monete di gioco, spese per l'uso effettivo dei servizi IA. Il saldo è separato dal metallo, dai componenti e dall'energia della partita. La meccanica non richiede criptovalute o blockchain.

### Servizi pagati con le monete

L'inferenza degli agenti di combattimento serve a interpretare ordini, scegliere tattiche e rivedere le decisioni in seguito a eventi importanti.

L'inferenza dell'agente di produzione serve a modificare progetti, pianificare lotti, assegnare risorse produttive e aggiornare le code entro le autorizzazioni concesse dal giocatore.

Il riconoscimento automatico del parlato (ASR) converte in testo le istruzioni vocali del giocatore.

La sintesi vocale (TTS) produce conferme, proposte e messaggi importanti da riprodurre a voce.

Il calcolo proposto converte in monete il costo del testo in ingresso e in uscita e dell'audio riconosciuto e sintetizzato, applicando le tariffe pubblicate. Tasso di cambio, margine, pacchetti di ricarica e addebito minimo vanno definiti dopo aver misurato il costo di una partita tipica.

### Modelli e contesto breve

Usare modelli rapidi ed economici, per esempio un modello adatto della famiglia Qwen. La scelta specifica e le prestazioni restano da determinare. I criteri sono latenza, costo, comprensione di istruzioni in varie lingue e affidabilità nel generare azioni strutturate. ASR e TTS possono usare modelli specializzati separati.

Il contesto di ogni agente contiene solo il ruolo, le istruzioni correnti, le azioni disponibili, uno stato compatto delle unità o della produzione e un riepilogo degli ultimi eventi significativi. Lo stato a lungo termine rimane nel gioco. I dati superati vengono sostituiti e gli eventi passati riassunti, senza inviare la cronologia completa o la telemetria di ogni fotogramma.

Le chiamate avvengono per nuovi ordini ed eventi significativi, con un limite di frequenza. Tra le chiamate, l'IA di gioco esegue il piano. Movimento, fuoco e fisica non richiedono inferenza a ogni fotogramma. Limitare le revisioni dei piani, la dimensione del contesto e la lunghezza delle risposte. Le risposte standard ripetute possono essere memorizzate nella cache.

### Trasparenza della spesa e verifica del prototipo

L'interfaccia mostra il saldo, la spesa per partita e il dettaglio dei quattro servizi. Il giocatore fissa un tetto alla spesa IA per partita, comprese le chiamate autonome. Se il saldo è insufficiente, il gioco avvisa in anticipo che non saranno disponibili nuove richieste e propone di proseguire con l'ultimo piano valido tramite l'IA di gioco ordinaria.

Il limite di frequenza delle decisioni IA è uguale per entrambi i partecipanti. Un saldo più alto non deve permettere automaticamente ordini più frequenti. Errori di servizio e tentativi automatici non devono produrre un doppio addebito per lo stesso risultato.

Registrare token in ingresso e uscita, durata di ASR e TTS, numero di chiamate e latenza di ogni servizio. Misurare il costo della partita, il consumo di monete, la latenza del comando vocale e il comportamento al raggiungimento del limite. Usare un saldo di prova e introdurre i pagamenti reali dopo aver verificato il modello di spesa.

Restano da stabilire valore e pacchetti delle monete, saldo iniziale, addebiti per richieste fallite, inclusione dell'avversario IA, costo obiettivo della partita e latenza accettabile. Tariffe e specifiche dei modelli non sono ancora definite.

## 11. Seconda fase: livelli, terreno ed edifici

La singola partita diventa una campagna. Ogni vittoria sblocca un livello più impegnativo con un avversario più forte, una mappa più complessa e una nuova meccanica. Aggiungere foreste, rocce, paludi, nebbia di guerra, edifici costruiti dagli operai e cristalli come risorsa rara.

Il terreno rivede la scelta dell'arena pianeggiante della sezione 7. Mantenere un'arena piatta per il banco di prova dei progetti.

### Terreno

Foreste. Impediscono il passaggio a robot e operai, bloccano la visuale e il fuoco diretto. L'artiglieria può colpire oltre il bosco se un alleato vede il bersaglio. Le foreste non sono distruttibili in questa fase.

Rocce. Sono invalicabili e lasciano passare visuale e fuoco. Un nemico dietro le rocce resta visibile e l'artiglieria è protetta dal combattimento ravvicinato.

Paludi. Rallentano a ×0,5 della velocità, o ×0,4 con telaio pesante, senza ostacolare la visuale. Si sceglie tra una via breve e lenta e una più lunga e veloce. Nelle paludi gli operai trasportano il minerale più lentamente.

La mappa usa una griglia di 100×60 celle, una unità di gioco per cella. Ogni cella indica il tipo di terreno e la distanza dall'ostacolo più vicino. I telai pesanti non entrano nei passaggi riservati ai leggeri. I robot seguono una linea retta quando è libera. Altrimenti A* calcola il percorso tenendo conto delle paludi. Campi di flusso precalcolati guidano verso obiettivi comuni come quartier generali, punti di raccolta e giacimenti.

Un generatore con seed verifica che i quartier generali siano collegati fra loro e a tutti i giacimenti da passaggi larghi almeno sei celle. Se serve, apre corridoi. Le prime mappe sono speculari e le ultime favoriscono l'avversario con una disposizione asimmetrica.

### Nebbia di guerra e ricognizione

Ogni fazione vede attraverso le proprie macchine e i propri edifici. Raggio visivo: 24 per il telaio leggero, 20 per il medio, 18 per il pesante, 18 per gli edifici e 24 per il quartier generale. Un modulo radar lo moltiplica per 1,3. La foresta interrompe la linea visiva. Rocce e paludi la lasciano libera.

Un nuovo modello nemico viene registrato solo se è direttamente visibile. Si può sparare solo a bersagli visibili. Il fuoco diretto richiede inoltre una linea visiva dal tiratore.

Gli agenti comandanti ricevono le osservazioni e l'ora dell'ultimo contatto al posto del numero esatto di unità nemiche. L'IA a regole usa le stesse informazioni.

Il giocatore vede sempre terreno ed edifici. Le macchine nemiche appaiono solo entro il raggio visivo e le aree inesplorate sono oscurate. In modalità «IA contro IA» lo spettatore vede l'intero campo.

### Campagna e difficoltà

La vittoria sblocca il livello successivo e la sconfitta permette di riprovare. I livelli sbloccati si scelgono dalla schermata iniziale. Il progresso si salva nel browser.

La difficoltà aumenta tramite il reddito avversario (il metallo consegnato dai suoi operai), i telai consentiti, la guarnigione, la resistenza del quartier generale, la mappa e la dottrina del generale, aggiunta al riepilogo in una sola riga. La guarnigione difende la base senza partecipare agli attacchi. La frequenza delle decisioni LLM è uguale per entrambe le parti, come previsto nella sezione 10. Un operaio extra o una seconda fabbrica iniziale darebbero un vantaggio troppo grande, quindi la campagna parte senza questi bonus.

Livello 1, «Campo di addestramento». Boschetti ai lati della mappa. Il nemico usa solo telai leggeri e ha reddito ×0,7.

Livello 2, «Boschetto». Una foresta divide il centro in tre corridoi. Il nemico può usare il telaio medio e ha reddito ×0,85. Il giocatore ottiene la torretta.

Livello 3, «Paludi». Palude centrale e foresta. Reddito nemico ×0,95. Il giocatore ottiene l'officina di riparazione.

Livello 4, «Selva». Foresta densa e cristalli al centro. Il nemico può usare tutti i telai e ha reddito ×1,0. Il giocatore ottiene radar e cristalli.

Livello 5, «Gola». Dorsali rocciose e una base dietro un muro di foresta con un solo varco. Reddito nemico ×1,1, guarnigione di due unità e dottrina difensiva. Il giocatore ottiene il deposito avanzato.

Livello 6, «Fortezza». Muro di foresta davanti alla base nemica. Reddito ×1,05, torretta d'artiglieria presso il quartier generale, che ha resistenza ×1,25. Le parti di livello 2 richiedono ora il laboratorio, che il giocatore ottiene.

Livello 7, «Ultimo baluardo». Mappa asimmetrica sfavorevole al giocatore. Reddito nemico ×1,15, guarnigione di tre macchine, resistenza del quartier generale ×1,25 e dottrina aggressiva.

Dal livello 8, modalità infinita. Nuova mappa a ogni livello, reddito nemico in crescita del 5% per livello e guarnigione più grande. Dal quarto livello infinito il nemico ottiene una seconda fabbrica.

Ogni livello introduce una meccanica. I valori sono stati scelti tramite partite senza interfaccia, con un comandante a regole al posto del giocatore. L'obiettivo è che vinca quasi sempre al livello 1 e circa una volta su dieci al livello 7. In modalità «IA contro IA» si può giocare su qualsiasi mappa senza handicap a favore di una fazione.

### Costruzione da parte degli operai

Un operaio costruisce l'edificio e sospende l'estrazione. Le risorse sono scalate al momento dell'ordine e compare un cantiere. Il gioco assegna l'operaio più vicino con il carico minore, che consegnerà a costruzione ultimata. Il lavoro avanza solo quando l'operaio è presso il cantiere. Una volta finito, torna automaticamente a estrarre.

La mancata estrazione fa parte del costo. Un operaio raccoglie circa 5 unità di metallo al secondo. Una fabbrica costa quindi circa 120–150 unità di metallo in più rispetto al prezzo nominale, e per gli edifici avanzati si aggiunge il tempo di viaggio.

Sotto il fuoco, l'operaio si ritira verso il quartier generale, la costruzione si ferma e il cantiere conserva i progressi. Se l'operaio viene distrutto, il gioco ne assegna un altro. Il nemico può demolire un cantiere incompleto. Senza operai il lavoro resta in attesa. Il quartier generale continua a fornire un operaio gratuito quando non ne rimane nessuno.

L'energia non modifica la velocità di costruzione, così una base senza corrente può costruire un generatore. Si possono aprire al massimo due cantieri. Due operai sullo stesso cantiere lavorano a velocità ×1,6, al prezzo del doppio della mancata estrazione. L'annullamento restituisce il 75% del costo.

Gli edifici iniziali e le fortificazioni nemiche dei livelli avanzati sono già pronti. Le regole di costruzione valgono anche per nuove fabbriche e centrali elettriche.

### Nuovi edifici

Gli edifici sorgono su piazzole assegnate dal generatore: circa otto in base e da due a quattro in avanti, presso giacimenti contesi e passaggi. Il giocatore costruisce dal pannello di produzione. L'agente ingegnere riceve un'azione con tipo di edificio e posizione: base, fronte, nord o sud.

Torretta. Difesa automatica, gittata 15, circa 35 danni al secondo. Costa 120 metallo e 30 componenti. Consuma 20 kW.

Officina di riparazione. Ripara fuori dal quartier generale al ritmo di 25 punti struttura al secondo. Le unità in ritirata secondo il piano si dirigono all'officina più vicina. Costa 140 metallo e 20 componenti. Consuma 60 kW durante la riparazione.

Torre radar. Visuale 40, bloccata dalla foresta. I riepiloghi mostrano il numero esatto di unità nemiche e il modello assemblato dalla loro fabbrica. Costa 160 metallo, 40 componenti e 20 cristalli. Consuma 40 kW.

Deposito avanzato. Punto di consegna vicino ai giacimenti lontani. I tragitti si accorciano, ma gli operai sono più esposti. Costa 180 metallo e consuma 10 kW.

Laboratorio. Sblocca i componenti di livello 2 durante la partita: plasma, cannone a rotaia e corazza reattiva. Costa 250 metallo, 80 componenti e 40 cristalli. Consuma 50 kW.

Torretta d'artiglieria. Tiro indiretto oltre le foreste verso un bersaglio avvistato a distanza massima 28. Costa 220 metallo, 60 componenti e 30 cristalli. Consuma 40 kW. All'inizio compare solo sul lato avversario dal livello 6.

Il primo gruppo comprende torretta, officina, radar e deposito. Il secondo comprende laboratorio e artiglieria.

### Cristalli

Metallo e componenti restano le risorse principali. I cristalli arrivano al livello 4 come risorsa rara legata al controllo della mappa. Ci sono due giacimenti al centro, tra quelli di metallo contesi, e nessuno nelle zone sicure.

Gli stessi operai estraggono cristalli a metà velocità e ne trasportano 25 per viaggio. Se le scorte scendono sotto la riserva desiderata, parte degli operai passa automaticamente ai cristalli. La riserva è stabilita dal giocatore o dall'agente ingegnere.

I cristalli sono necessari per componenti di livello 2 (10–25 unità), telai pesanti (20) e gli edifici elencati sopra. Gli elementi di base continuano a costare metallo e componenti, quindi il gioco ai livelli 1–3 resta quello attuale.

### Agenti e interfaccia

I prompt degli agenti in russo e in inglese ricevono una riga sulla mappa, informazioni su cosa è stato avvistato e quando, l'elenco degli edifici disponibili, le riserve di cristalli e, per il generale, la dottrina del livello. Il catalogo aggiunge un campo per componente per rientrare nel contesto di 4096 token del modello eseguito sul dispositivo.

L'IA a regole costruisce torrette e officine in base al livello e usa soltanto dati osservati. Il tattico protegge chi costruisce come protegge chi estrae.

L'interfaccia aggiunge una scelta del livello, numero del livello e cristalli nella barra in alto, pulsanti dei nuovi edifici e stato dei cantieri nel pannello di produzione, il pulsante «Livello successivo» nella schermata di vittoria, terreno e nebbia sulla minimappa. Tutte le stringhe sono tradotte in russo, inglese e italiano.

### Ordine di implementazione

1. Terreno e navigazione: griglia, foreste e rocce, ricerca dei percorsi, generazione della mappa, disegno di alberi e massi e minimappa.
2. Nebbia di guerra: visuale, linea di tiro, artiglieria su bersagli avvistati, ricognizione degli agenti e oscuramento.
3. Campagna: livelli, avanzamento, schermate, modificatori nemici, paludi e dottrina del generale.
4. Costruzione da parte degli operai per tutti gli edifici, comprese fabbriche e centrali.
5. Primo gruppo di edifici e piazzole.
6. Cristalli, laboratorio e torretta d'artiglieria.
7. Bilanciamento: partite senza interfaccia con IA a regole a ogni livello, poi partite effettive con LLM.

Ogni passo è una modifica separata che lascia il gioco funzionante.

### Rischi

Unità bloccate e carico della ricerca del percorso. Le contromisure includono mappe delle distanze dagli ostacoli, campi di flusso, ricalcolo del percorso in caso di blocco e passaggi larghi almeno sei celle.

Crescita del contesto degli agenti, soprattutto su iOS. Usare una riga per la mappa e un campo aggiuntivo per componente.

I test di bilanciamento esistenti presuppongono una mappa piatta, che resta disponibile per quei test e per il banco di prova dei progetti.
