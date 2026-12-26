-- P: permiso con goce de haber, sin horas extra ni cobertura física.
update public.turnos_y_condiciones set nombre='Permiso con goce de haber', jornada_horas=0,color_cobertura='#ED7D31' where codigo='P';
update public.control_sincronizacion set revision=revision+1, actualizado_en=now() where identificador=1;
