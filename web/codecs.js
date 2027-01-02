// A file-origin WebKit worker cannot start Mediabunny's nested blob worker.
// Run its unchanged bundled codec entry inside the dedicated decode worker.
// Each side retains its own queue and ownership of transferred audio buffers.
function localCodec(start){
  const {port1,port2}=new MessageChannel();
  const terminate=()=>{port1.close();port2.close()};
  try{
    start(port2);
    port1.start();
    port2.start();
    return {
      addEventListener:(...args)=>port1.addEventListener(...args),
      postMessage:(...args)=>port1.postMessage(...args),
      terminate
    };
  }catch(error){
    terminate();
    throw error;
  }
}
