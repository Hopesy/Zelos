const reserved=new Set(['ctrl+a','ctrl+c','ctrl+v','ctrl+x','ctrl+z','ctrl+y','ctrl+l','ctrl+w','ctrl+r','ctrl+t','meta+a','meta+c','meta+v','meta+x','meta+z','meta+w','meta+r','meta+t']);
export function pluginShortcut(event:{key:string;ctrlKey:boolean;altKey:boolean;shiftKey:boolean;metaKey:boolean;isComposing:boolean;repeat?:boolean},commands:{name:string;shortcut?:string}[]){
 if(event.isComposing||event.repeat)return;
 const key=event.key.toLowerCase(),modifiers=[event.ctrlKey?'ctrl':'',event.altKey?'alt':'',event.shiftKey?'shift':'',event.metaKey?'meta':''].filter(Boolean);
 if(!modifiers.length&&!/^f\d{1,2}$/.test(key))return;
 const identity=[...modifiers,key].join('+');if(reserved.has(identity))return;
 return commands.find(command=>command.shortcut?.toLowerCase().split('+').sort().join('+')===identity.split('+').sort().join('+'))?.name;
}
