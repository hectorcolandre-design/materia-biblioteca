// Configuracion publica de la biblioteca en la nube.
//
// La clave que va aca es la PUBLISHABLE (sb_publishable_...), no la secreta.
// Supabase la disena para viajar al navegador: sola no da acceso a nada,
// porque las politicas RLS solo devuelven filas al usuario que inicio sesion.
// La clave sb_secret_... NUNCA va en este archivo.
window.CONFIG = {
  url: 'https://daxyushhzcerkediosxr.supabase.co',
  key: 'sb_publishable_bH5B-1PsVeICOozj8lBFeg_FShs_wdz'
};
