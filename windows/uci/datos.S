# mete la red y los pesos adentro del programa
    .section .rdata,"dr"
    .global red_adentro, red_adentro_fin, pesos_adentro, pesos_adentro_fin
    .balign 64
red_adentro:
    .incbin "red.nnue"
red_adentro_fin:
    .balign 64
pesos_adentro:
    .incbin "weights.txt"
pesos_adentro_fin:
    .byte 0
